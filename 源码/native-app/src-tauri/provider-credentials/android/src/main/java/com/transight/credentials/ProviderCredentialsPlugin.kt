package com.transight.credentials

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.util.concurrent.Executors

@InvokeArg
class SaveArguments { var key: String = "" }

@TauriPlugin
class ProviderCredentialsPlugin(activity: Activity) : Plugin(activity) {
    // Storage failure must not prevent offline reading or application startup.
    private val vault by lazy { CredentialVault(activity.applicationContext) }
    private val queue = Executors.newSingleThreadExecutor { work ->
        Thread(work, "transight-credentials").apply { isDaemon = true }
    }

    private fun execute(invoke: Invoke, operation: () -> Unit) {
        queue.execute {
            try { operation() }
            catch (_: Exception) {
                // Never pass the exception to Invoke.reject: Tauri logs that overload.
                invoke.reject("credential-store")
            }
        }
    }

    @Command
    fun read(invoke: Invoke) = execute(invoke) {
        val bytes = vault.read()
        try {
            val result = JSObject()
            // This response is consumed only by Rust PluginHandle. All WebView
            // invokes are rejected by the Rust plugin handler, including read.
            if (bytes != null) result.put("key", String(bytes, Charsets.US_ASCII))
            invoke.resolve(result)
        } finally { bytes?.fill(0) }
    }

    @Command
    fun save(invoke: Invoke) = execute(invoke) {
        val args = invoke.parseArgs(SaveArguments::class.java)
        val bytes = args.key.toByteArray(Charsets.UTF_8)
        args.key = ""
        try { vault.save(bytes); invoke.resolve() }
        finally { bytes.fill(0) }
    }

    @Command
    fun remove(invoke: Invoke) = execute(invoke) { vault.remove(); invoke.resolve() }
}
