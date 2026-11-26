package expo.modules.yummyupdates

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.MessageDigest

class UpdateFileProvider : FileProvider()

class YummyUpdatesModule : Module() {
  private val stateLock = Any()
  private val context: Context get() = checkNotNull(appContext.reactContext)
  private val downloads get() = checkNotNull(context.getSystemService(DownloadManager::class.java))
  private val prefs get() = context.getSharedPreferences("yummy_update", Context.MODE_PRIVATE)
  private val stagingDir get() = File(context.cacheDir, "yummy-update")

  override fun definition() = ModuleDefinition {
    Name("YummyUpdates")

    Function("supportedAbis") { Build.SUPPORTED_ABIS.toList() }
    AsyncFunction("status") { synchronized(stateLock) { readStatus() } }
    AsyncFunction("download") { version: String, abi: String, size: Long, digest: String ->
      synchronized(stateLock) { startDownload(version, abi, size, digest) }
    }
    AsyncFunction("cancel") { synchronized(stateLock) { clearDownload() } }
    AsyncFunction("install") {
      synchronized(stateLock) { openInstaller() }
    }
  }

  private fun startDownload(version: String, abi: String, size: Long, digest: String) {
    require(VERSION.matches(version) && (abi == "universal" || abi in Build.SUPPORTED_ABIS))
    require(size in 1..MAX_APK_BYTES && DIGEST.matches(digest))
    val installedVersion = installedPackage().versionName.orEmpty()
    require(VERSION.matches(installedVersion) && isNewer(version, installedVersion))
    if (readStatus()["state"] in listOf("downloading", "ready")) return

    clearDownload()
    val name = "yummy-v$version-$abi-release.apk"
    val request = DownloadManager.Request(Uri.parse("$RELEASES/download/v$version/$name"))
      .setTitle("Yummy $version")
      .setDescription("Downloading app update")
      .setMimeType(APK_MIME)
      .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
      .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, name)
    val id = downloads.enqueue(request)
    if (!prefs.edit().putLong("id", id).putString("version", version)
        .putString("digest", digest).putLong("size", size).commit()) {
      downloads.remove(id)
      error("Could not save update download")
    }
  }

  private fun readStatus(): Map<String, Any> {
    val id = prefs.getLong("id", -1)
    if (id == -1L) return mapOf("state" to "idle")
    val version = prefs.getString("version", "").orEmpty()
    val installedVersion = installedPackage().versionName.orEmpty()
    if (VERSION.matches(installedVersion) && !isNewer(version, installedVersion)) {
      clearDownload()
      return mapOf("state" to "idle")
    }
    val size = prefs.getLong("size", 0)
    downloads.query(DownloadManager.Query().setFilterById(id))?.use { cursor ->
      if (cursor.moveToFirst()) {
        val status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
        val bytes = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
        if (bytes > size || bytes > MAX_APK_BYTES) {
          downloads.remove(id)
          return mapOf("state" to "failed", "version" to version)
        }
        return when (status) {
          DownloadManager.STATUS_SUCCESSFUL -> mapOf("state" to "ready", "version" to version)
          DownloadManager.STATUS_FAILED -> mapOf("state" to "failed", "version" to version)
          else -> mapOf("state" to "downloading", "version" to version, "bytes" to bytes,
            "total" to size, "waiting" to (status == DownloadManager.STATUS_PAUSED))
        }
      }
    }
    return mapOf("state" to "failed", "version" to version)
  }

  private fun clearDownload() {
    val id = prefs.getLong("id", -1)
    if (id != -1L) downloads.remove(id)
    prefs.edit().clear().commit()
    File(stagingDir, "update.apk").delete()
    File(stagingDir, "pending.apk").delete()
  }

  private fun openInstaller(): String {
    check(readStatus()["state"] == "ready")
    val activity = checkNotNull(appContext.currentActivity)
    val manager = context.packageManager
    val size = prefs.getLong("size", 0)
    val digest = prefs.getString("digest", "").orEmpty()
    val version = prefs.getString("version", "").orEmpty()
    val id = prefs.getLong("id", -1)
    val candidate = File(stagingDir, "pending.apk")
    val file = File(stagingDir, "update.apk")
    try {
      stagingDir.mkdirs()
      val apk = downloads.openDownloadedFile(id)
      ParcelFileDescriptor.AutoCloseInputStream(apk).use { input ->
        val hash = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(64 * 1024)
        var bytes = 0L
        candidate.outputStream().use { output ->
          while (true) {
            val count = input.read(buffer)
            if (count == -1) break
            bytes += count
            check(bytes <= size)
            hash.update(buffer, 0, count)
            output.write(buffer, 0, count)
          }
        }
        check(bytes == size && hash.digest().joinToString("") { "%02x".format(it) } == digest)
      }
      val installed = installedPackage()
      val update = checkNotNull(manager.getPackageArchiveInfo(candidate.absolutePath, signatureFlags))
      val installedSignatures = signatures(installed)
      check(update.packageName == installed.packageName && update.versionName == version &&
        PackageInfoCompat.getLongVersionCode(update) > PackageInfoCompat.getLongVersionCode(installed) &&
        installedSignatures.isNotEmpty() && signatures(update) == installedSignatures)
      check(candidate.renameTo(file))
    } catch (_: Exception) {
      downloads.remove(id)
      candidate.delete()
      file.delete()
      return "invalid"
    }

    if (Build.VERSION.SDK_INT >= 26 && !manager.canRequestPackageInstalls()) {
      activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
        Uri.fromParts("package", context.packageName, null)))
      return "permission"
    }

    val uri = FileProvider.getUriForFile(context, "${context.packageName}.yummy-update", file)
    val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, APK_MIME)
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    activity.startActivity(intent)
    return "installer"
  }

  @Suppress("DEPRECATION")
  private val signatureFlags: Int get() = if (Build.VERSION.SDK_INT >= 28) {
    PackageManager.GET_SIGNING_CERTIFICATES
  } else PackageManager.GET_SIGNATURES

  @Suppress("DEPRECATION")
  private fun signatures(info: PackageInfo) = if (Build.VERSION.SDK_INT >= 28) {
    info.signingInfo?.apkContentsSigners.orEmpty().toSet()
  } else info.signatures.orEmpty().toSet()

  @Suppress("DEPRECATION")
  private fun installedPackage() = context.packageManager.getPackageInfo(context.packageName, signatureFlags)

  private fun isNewer(candidate: String, installed: String): Boolean {
    val current = installed.split('.').map(String::toInt)
    return candidate.split('.').map(String::toInt).zip(current)
      .firstOrNull { (next, previous) -> next != previous }
      ?.let { (next, previous) -> next > previous } ?: false
  }

  private companion object {
    const val RELEASES = "https://github.com/kunalkcube/yummy/releases"
    const val APK_MIME = "application/vnd.android.package-archive"
    const val MAX_APK_BYTES = 200L * 1024 * 1024
    val VERSION = Regex("(?:0|[1-9][0-9]{0,8})(?:\\.(?:0|[1-9][0-9]{0,8})){2}")
    val DIGEST = Regex("[a-f0-9]{64}")
  }
}
