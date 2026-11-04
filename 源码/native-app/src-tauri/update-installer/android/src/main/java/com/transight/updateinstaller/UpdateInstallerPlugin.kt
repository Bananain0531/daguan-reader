package com.transight.updateinstaller

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.FileProvider
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Plugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.UUID

@InvokeArg
class InstallArgs {
    lateinit var path: String
    lateinit var appId: String
    lateinit var sha256: String
    lateinit var expectedVersion: String
    var sizeBytes: Long = 0
}

/** Rust-only bridge: no renderer IPC permission is registered for this plugin. */
@TauriPlugin
class UpdateInstallerPlugin(private val activity: Activity) : Plugin(activity) {
    private var pendingApk: File? = null
    private fun version(info: PackageInfo): Long = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
    @Suppress("DEPRECATION")
    private fun certificates(info: PackageInfo): Set<String> {
        val signatures = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures
        return signatures?.map { signature -> MessageDigest.getInstance("SHA-256").digest(signature.toByteArray()).joinToString("") { "%02x".format(it.toInt() and 255) } }?.toSet() ?: emptySet()
    }
    @Command
    fun installVerified(invoke: Invoke) {
        val args = invoke.parseArgs(InstallArgs::class.java)
        Thread {
            var staged: File? = null
            try {
                require(args.appId == activity.packageName)
                require(args.sizeBytes in 1..2147483648L && args.sha256.matches(Regex("[0-9a-fA-F]{64}")))
                val pm = activity.packageManager
                if (Build.VERSION.SDK_INT >= 26 && !pm.canRequestPackageInstalls()) {
                    // Permission is an explicit prerequisite. Never silently change it.
                    throw IllegalStateException("Allow installation from this application in Android Settings, then retry.")
                }
                val source = File(args.path)
                val packageRoot = File(activity.dataDir, "update-trust/packages").canonicalFile
                require(source.canonicalFile.parentFile == packageRoot)
                require(source.isFile && source.canonicalFile == source.absoluteFile && source.length() == args.sizeBytes)
                val directory = File(activity.cacheDir, "transight-verified-updates")
                require(directory.canonicalFile == directory.absoluteFile)
                require(directory.mkdirs() || directory.isDirectory)
                directory.listFiles()?.forEach { previous ->
                    if (previous.canonicalFile.parentFile == directory.canonicalFile && previous.isFile &&
                        previous.name.matches(Regex("[0-9a-fA-F-]{36}\\.apk")) && System.currentTimeMillis() - previous.lastModified() > 7L * 86400000L) {
                        previous.delete()
                    }
                }
                val destination = File(directory, UUID.randomUUID().toString() + ".apk")
                require(destination.createNewFile())
                staged = destination
                val digest = MessageDigest.getInstance("SHA-256")
                var total = 0L
                FileOutputStream(destination).use { output ->
                    source.inputStream().use { input ->
                        val buffer = ByteArray(65536)
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            total += count
                            require(total <= args.sizeBytes)
                            digest.update(buffer, 0, count)
                            output.write(buffer, 0, count)
                        }
                    }
                    output.fd.sync()
                }
                val actualHash = digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) }
                require(total == args.sizeBytes && actualHash.equals(args.sha256, ignoreCase = true))
                @Suppress("DEPRECATION")
                val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
                @Suppress("DEPRECATION")
                val current = pm.getPackageInfo(activity.packageName, flags)
                val incoming = pm.getPackageArchiveInfo(destination.absolutePath, flags) ?: throw IllegalArgumentException("Invalid APK")
                require(incoming.packageName == activity.packageName && incoming.versionName == args.expectedVersion)
                require(version(incoming) > version(current))
                val installedCerts = certificates(current)
                require(installedCerts.isNotEmpty() && certificates(incoming) == installedCerts)
                require(destination.setReadOnly())
                val uri = FileProvider.getUriForFile(activity, activity.packageName + ".transight.updates", destination)
                activity.runOnUiThread {
                    try {
                        @Suppress("DEPRECATION")
                        val intent = Intent(Intent.ACTION_INSTALL_PACKAGE).setDataAndType(uri, "application/vnd.android.package-archive")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            .putExtra(Intent.EXTRA_RETURN_RESULT, true)
                        pendingApk = destination
                        startActivityForResult(invoke, intent, "installationResult")
                    } catch (error: Exception) { destination.delete(); invoke.reject("Android installation handoff failed") }
                }
            } catch (error: Exception) { staged?.delete(); invoke.reject(error.message ?: "APK verification failed") }
        }.start()
    }
    @ActivityCallback
    fun installationResult(invoke: Invoke, result: ActivityResult) {
        pendingApk?.delete(); pendingApk = null
        if (result.resultCode == Activity.RESULT_OK) {
            // Report only that the system workflow returned successfully. The
            // next process must establish the actually running application version.
            val response = JSObject(); response.put("state", "handed_to_system"); invoke.resolve(response)
        } else {
            // Rejecting restores Rust's ready state; the next attempt requires
            // a fresh save barrier and explicit confirmation.
            invoke.reject("Android installation cancelled or failed; retry is available")
        }
    }
}
