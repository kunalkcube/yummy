use reqwest::{
    dns::{Addrs, Name, Resolve, Resolving},
    header, Client, ClientBuilder, Response, Url,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io,
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{http, State};
use tokio::sync::Mutex;

const TMDB_API: &str = "api.themoviedb.org";
const TMDB_IMAGES: &str = "image.tmdb.org";
const DNS_HOST: &str = "cloudflare-dns.com";
const API_LIMIT: usize = 8 * 1024 * 1024;
const IMAGE_LIMIT: usize = 16 * 1024 * 1024;

#[derive(Deserialize)]
struct DnsAnswer {
    #[serde(rename = "data")]
    address: String,
    #[serde(rename = "TTL")]
    ttl: u64,
}

#[derive(Deserialize)]
struct DnsReply {
    #[serde(rename = "Answer", default)]
    answers: Vec<DnsAnswer>,
}

type DnsCache = HashMap<String, (Instant, Vec<SocketAddr>)>;

struct TmdbDns {
    doh: [Client; 2],
    cache: Arc<Mutex<DnsCache>>,
}

async fn dns_query(client: &Client, host: &str, record: &str) -> Vec<DnsAnswer> {
    let url = format!("https://{DNS_HOST}/dns-query?name={host}&type={record}");
    let Ok(response) = client
        .get(url)
        .header(header::ACCEPT, "application/dns-json")
        .send()
        .await
    else {
        return Vec::new();
    };
    response
        .json::<DnsReply>()
        .await
        .map(|reply| reply.answers)
        .unwrap_or_default()
}

impl Resolve for TmdbDns {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_owned();
        let clients = self.doh.clone();
        let cache = self.cache.clone();
        Box::pin(async move {
            if host != TMDB_API && host != TMDB_IMAGES {
                return Err(io::Error::other("Unexpected TMDB hostname").into());
            }
            let mut cache = cache.lock().await;
            if let Some((expires, addrs)) = cache.get_mut(&host) {
                if *expires > Instant::now() {
                    addrs.rotate_left(1);
                    return Ok(Box::new(addrs.clone().into_iter()) as Addrs);
                }
            }
            for client in &clients {
                let (ipv4, ipv6) = tokio::join!(
                    dns_query(client, &host, "A"),
                    dns_query(client, &host, "AAAA")
                );
                let mut ttl = 300;
                let addrs: Vec<_> = ipv4
                    .into_iter()
                    .chain(ipv6)
                    .filter_map(|answer| {
                        let ip = answer.address.parse::<IpAddr>().ok()?;
                        ttl = ttl.min(answer.ttl);
                        Some(SocketAddr::new(ip, 0))
                    })
                    .collect();
                if !addrs.is_empty() {
                    cache.insert(
                        host,
                        (Instant::now() + Duration::from_secs(ttl), addrs.clone()),
                    );
                    return Ok(Box::new(addrs.into_iter()) as Addrs);
                }
            }
            Err(io::Error::other("Cloudflare returned no TMDB addresses").into())
        })
    }
}

struct CatalogDns;

fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [first, second, ..] = ip.octets();
            first > 0
                && first < 224
                && !ip.is_private()
                && !ip.is_loopback()
                && !ip.is_link_local()
                && !(first == 100 && (64..=127).contains(&second))
                && !(first == 198 && (18..=19).contains(&second))
        }
        IpAddr::V6(ip) => ip.to_ipv4_mapped().map_or_else(
            || ip.segments()[0] >= 0x2000 && ip.segments()[0] < 0x4000,
            |v4| is_public(v4.into()),
        ),
    }
}

impl Resolve for CatalogDns {
    fn resolve(&self, name: Name) -> Resolving {
        let hostname = name.as_str().to_owned();
        Box::pin(async move {
            let addresses: Vec<_> = tokio::net::lookup_host((hostname.as_str(), 0))
                .await?
                .filter(|addr| is_public(addr.ip()))
                .collect();
            if addresses.is_empty() {
                return Err(io::Error::other("Catalog domain has no public address").into());
            }
            Ok(Box::new(addresses.into_iter()) as Addrs)
        })
    }
}

pub struct Network {
    tmdb: Client,
    tmdb_fallback: Client,
    catalog: Client,
}

fn client() -> ClientBuilder {
    Client::builder()
        .timeout(Duration::from_secs(15))
        .connect_timeout(Duration::from_secs(4))
        .redirect(reqwest::redirect::Policy::none())
}

impl Network {
    pub fn new() -> Result<Self, reqwest::Error> {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let bootstrap = [
            "1.1.1.1:443",
            "1.0.0.1:443",
            "[2606:4700:4700::1111]:443",
            "[2606:4700:4700::1001]:443",
        ]
        .map(|value| value.parse().expect("Valid Cloudflare resolver address"));
        let doh = [
            client()
                .no_proxy()
                .timeout(Duration::from_secs(4))
                .build()?,
            client()
                .no_proxy()
                .timeout(Duration::from_secs(4))
                .resolve_to_addrs(DNS_HOST, &bootstrap)
                .build()?,
        ];
        Ok(Self {
            tmdb: client().build()?,
            tmdb_fallback: client()
                .no_proxy()
                .connect_timeout(Duration::from_secs(13))
                .dns_resolver(Arc::new(TmdbDns {
                    doh,
                    cache: Arc::new(Mutex::new(HashMap::new())),
                }))
                .build()?,
            catalog: client()
                .no_proxy()
                .cookie_store(true)
                .dns_resolver(Arc::new(CatalogDns))
                .build()?,
        })
    }

    async fn fetch_tmdb(
        &self,
        url: Url,
        authorization: Option<String>,
    ) -> Result<Response, reqwest::Error> {
        let request = |client: &Client| {
            let request = client.get(url.clone());
            if let Some(value) = &authorization {
                request.header(header::AUTHORIZATION, value.as_str())
            } else {
                request
            }
        };
        match request(&self.tmdb).send().await {
            Err(error) if error.is_connect() || error.is_timeout() => {
                match request(&self.tmdb_fallback).send().await {
                    // The resolver rotates cached addresses between fresh connections.
                    Err(error) if error.is_connect() && !error.is_timeout() => {
                        request(&self.tmdb_fallback).send().await
                    }
                    fallback => fallback,
                }
            }
            response => response,
        }
    }
}

fn https_url(input: &str) -> Result<Url, String> {
    if input.len() > 8192 {
        return Err("URL is too long".into());
    }
    let url = Url::parse(input).map_err(|_| "Invalid URL")?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err("An HTTPS URL without credentials is required".into());
    }
    Ok(url)
}

pub fn catalog_url(input: &str) -> Result<Url, String> {
    let url = https_url(input)?;
    let valid_host = matches!(url.host(), Some(url::Host::Domain(host))
    if host.contains('.') && !host.ends_with('.') && !host.ends_with(".localhost") && !host.ends_with(".local"));
    if !valid_host {
        return Err("Enter a public HTTPS service domain".into());
    }
    Ok(url)
}

fn catalog_request_allowed(path: &str, post: bool) -> bool {
    if post {
        return path == "/mobile/verify2.php";
    }
    if matches!(path, "/mobile/home" | "/search.php") {
        return true;
    }
    let mut parts = path.trim_start_matches('/').split('/');
    if parts.next() != Some("mobile") {
        return false;
    }
    let endpoint = match parts.next() {
        Some("pv" | "hs") => parts.next(),
        value => value,
    };
    matches!(
        endpoint,
        Some("search.php" | "post.php" | "episodes.php" | "playlist.php")
    ) && parts.next().is_none()
}

async fn read_body(mut response: Response, limit: usize) -> Result<Vec<u8>, String> {
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err("Response too large".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Could not read response")?
    {
        if bytes.len() + chunk.len() > limit {
            return Err("Response too large".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkResponse {
    status: u16,
    body: String,
    set_cookie: Vec<String>,
}

async fn text_response(
    response: Response,
    include_session: bool,
) -> Result<NetworkResponse, String> {
    let status = response.status().as_u16();
    let cookies = if include_session {
        response
            .headers()
            .get_all(header::SET_COOKIE)
            .iter()
            .filter_map(|header| {
                let value = header.to_str().ok()?.split(';').next()?;
                valid_session_cookie(value).then(|| value.to_owned())
            })
            .collect()
    } else {
        Vec::new()
    };
    let body = String::from_utf8_lossy(&read_body(response, API_LIMIT).await?).into_owned();
    Ok(NetworkResponse {
        status,
        body,
        set_cookie: cookies,
    })
}

fn valid_session_cookie(cookie: &str) -> bool {
    cookie.strip_prefix("t_hash_t=").is_some_and(|value| {
        !value.is_empty()
            && value.len() <= 2048
            && value
                .bytes()
                .all(|b| (0x21..=0x7e).contains(&b) && !matches!(b, b'"' | b',' | b';' | b'\\'))
    })
}

#[tauri::command]
pub async fn catalog_request(
    network: State<'_, Network>,
    url: String,
    body: Option<String>,
    cookie: Option<String>,
    user_agent: String,
) -> Result<NetworkResponse, String> {
    request_catalog(
        &network.catalog,
        catalog_url(&url)?,
        body,
        cookie,
        user_agent,
    )
    .await
}

async fn request_catalog(
    client: &Client,
    url: Url,
    body: Option<String>,
    cookie: Option<String>,
    user_agent: String,
) -> Result<NetworkResponse, String> {
    if !catalog_request_allowed(url.path(), body.is_some()) || user_agent.len() > 512 {
        return Err("Unsupported Catalog request".into());
    }
    let mut request = if let Some(body) = body {
        if !body.starts_with("verify=") || body.contains('&') || body.len() > 4096 {
            return Err("Invalid activation request".into());
        }
        client
            .post(url)
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(body)
    } else {
        client.get(url)
    };
    if let Some(cookie) = cookie.filter(|cookie| valid_session_cookie(cookie)) {
        request = request.header(header::COOKIE, cookie);
    }
    let response = request
        .header(header::USER_AGENT, user_agent)
        .send()
        .await
        .map_err(|_| "Could not reach the Catalog service")?;
    text_response(response, true).await
}

#[tauri::command]
pub fn open_catalog_activation(base_url: String, url: String) -> Result<(), String> {
    let base = catalog_url(&base_url)?;
    let url = catalog_url(&url)?;
    if url.host_str() != Some(format!("userver.{}", base.host_str().unwrap_or_default()).as_str())
        || url.path() != "/"
    {
        return Err("Invalid Catalog activation link".into());
    }
    open::that_detached(url.as_str()).map_err(|_| "Could not open the activation page".into())
}

#[tauri::command]
pub async fn tmdb_request(
    network: State<'_, Network>,
    url: String,
    authorization: Option<String>,
) -> Result<NetworkResponse, String> {
    let url = https_url(&url)?;
    if url.host_str() != Some(TMDB_API) || url.port().is_some() || !url.path().starts_with("/3/") {
        return Err("Invalid TMDB API URL".into());
    }
    let response = network
        .fetch_tmdb(url, authorization)
        .await
        .map_err(|_| "Could not reach TMDB")?;
    text_response(response, false).await
}

pub async fn artwork_response(network: &Network, uri: &http::Uri) -> http::Response<Vec<u8>> {
    async fn fetch(network: &Network, uri: &http::Uri) -> Result<http::Response<Vec<u8>>, String> {
        let path = uri.path();
        let parts: Vec<_> = path.split('/').collect();
        if uri.query().is_some()
            || path.len() > 180
            || parts.len() != 3
            || !matches!(
                parts[1],
                "w185" | "w300" | "w342" | "w500" | "w780" | "w1280" | "original"
            )
            || !parts[2]
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
        {
            return Err("Invalid artwork path".into());
        }
        let content_type = match parts[2].rsplit_once('.').map(|(_, suffix)| suffix) {
            Some("jpg" | "jpeg") => "image/jpeg",
            Some("png") => "image/png",
            Some("webp") => "image/webp",
            _ => return Err("Unsupported artwork format".into()),
        };
        let url = https_url(&format!("https://{TMDB_IMAGES}/t/p{path}"))?;
        let response = network
            .fetch_tmdb(url, None)
            .await
            .map_err(|_| "Artwork unavailable")?;
        if !response.status().is_success() {
            return Err("Artwork unavailable".into());
        }
        http::Response::builder()
            .header(http::header::CONTENT_TYPE, content_type)
            .header(http::header::CACHE_CONTROL, "public, max-age=86400")
            .header("X-Content-Type-Options", "nosniff")
            .body(read_body(response, IMAGE_LIMIT).await?)
            .map_err(|_| "Invalid artwork response".into())
    }
    fetch(network, uri).await.unwrap_or_else(|_| {
        http::Response::builder()
            .status(404)
            .body(Vec::new())
            .unwrap()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_requests_are_limited_to_the_service_protocol() {
        assert!(catalog_url("https://media.example.com/mobile/home").is_ok());
        for url in [
            "https://127.0.0.1/mobile/home",
            "https://user@media.example.com/mobile/home",
            "http://media.example.com/",
            "https://media.local/mobile/home",
        ] {
            assert!(catalog_url(url).is_err());
        }
        for path in [
            "/mobile/home",
            "/search.php",
            "/mobile/post.php",
            "/mobile/pv/episodes.php",
            "/mobile/hs/playlist.php",
        ] {
            assert!(catalog_request_allowed(path, false) && !catalog_request_allowed(path, true));
        }
        assert!(catalog_request_allowed("/mobile/verify2.php", true));
        assert!(!catalog_request_allowed("/mobile/admin.php", false));
        assert!(!catalog_request_allowed("/mobile/verify2.php", false));
        assert!(valid_session_cookie("t_hash_t=abcdef%20"));
        assert!(!valid_session_cookie("t_hash_t=abcdef; another=1"));
        assert!(!is_public("::ffff:127.0.0.1".parse().unwrap()));
        assert!(!is_public("169.254.169.254".parse().unwrap()));
    }

    #[test]
    fn catalog_activation_retains_challenge_and_reuses_issued_session() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
            thread,
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let steps = [
                (
                    "GET /mobile/home ",
                    "",
                    "Set-Cookie: addhash=challenge; Path=/mobile\r\n",
                    "<body data-addhash=\"challenge\">",
                ),
                (
                    "POST /mobile/verify2.php ",
                    "cookie: addhash=challenge",
                    "Set-Cookie: t_hash_t=verified; Path=/mobile\r\n",
                    r#"{"statusup":"All Done"}"#,
                ),
                (
                    "GET /mobile/post.php ",
                    "cookie: t_hash_t=verified",
                    "",
                    r#"{"status":"y"}"#,
                ),
            ];
            for (request, cookie, header, body) in steps {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut reader = BufReader::new(&mut socket);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                assert!(line.starts_with(request), "{line}");
                let mut headers = String::new();
                loop {
                    line.clear();
                    if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                        break;
                    }
                    headers.push_str(&line.to_ascii_lowercase());
                }
                assert!(headers.contains(cookie), "Challenge/session cookie missing");
                write!(socket, "HTTP/1.1 200 OK\r\n{header}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        tauri::async_runtime::block_on(async {
            let activation = client().no_proxy().cookie_store(true).build().unwrap();
            let endpoint = |path| Url::parse(&format!("{origin}{path}")).unwrap();
            let home = request_catalog(
                &activation,
                endpoint("/mobile/home"),
                None,
                None,
                "Yummy".into(),
            )
            .await
            .unwrap();
            assert!(home.body.contains("data-addhash"));
            assert!(home.set_cookie.is_empty());
            let poll = request_catalog(
                &activation,
                endpoint("/mobile/verify2.php"),
                Some("verify=challenge".into()),
                None,
                "Yummy".into(),
            )
            .await
            .unwrap();
            assert!(poll.body.contains("All Done"));
            assert_eq!(poll.set_cookie, ["t_hash_t=verified"]);
            let restored = client().no_proxy().cookie_store(true).build().unwrap();
            let probe = request_catalog(
                &restored,
                endpoint("/mobile/post.php"),
                None,
                poll.set_cookie.first().cloned(),
                "Yummy".into(),
            )
            .await
            .unwrap();
            assert_eq!(probe.body, r#"{"status":"y"}"#);
        });
        server.join().unwrap();
    }

    #[test]
    #[ignore = "Uses public TMDB and Cloudflare endpoints"]
    fn cloudflare_resolves_api_and_artwork_with_normal_tls() {
        struct FailedDns;
        impl Resolve for FailedDns {
            fn resolve(&self, _: Name) -> Resolving {
                Box::pin(async { Err(io::Error::other("Test device DNS failure").into()) })
            }
        }
        tauri::async_runtime::block_on(async {
            let mut network = Network::new().unwrap();
            network.tmdb = client()
                .no_proxy()
                .dns_resolver(Arc::new(FailedDns))
                .build()
                .unwrap();
            let url = Url::parse("https://api.themoviedb.org/3/configuration").unwrap();
            let api = network.fetch_tmdb(url, None).await.unwrap();
            assert_eq!(api.status(), 401);
            let uri = "/w500/qJ2tW6WMUDux911r6m7haRef0WH.jpg".parse().unwrap();
            let art = artwork_response(&network, &uri).await;
            assert_eq!(art.status(), 200);
            assert!(art.body().starts_with(&[0xff, 0xd8, 0xff]));
        });
    }
}
