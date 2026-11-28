package com.transight.reader.open

import android.graphics.Rect
import android.os.Bundle
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.annotation.Keep
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
    private var readerView: WebView? = null
    private var imeVisible = false
    private var bookSelectionContext: BookSelectionContext? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)

        val content = findViewById<View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val occupied = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            )
            view.setPadding(occupied.left, occupied.top, occupied.right, occupied.bottom)
            val visible = insets.isVisible(WindowInsetsCompat.Type.ime())
            if (visible != imeVisible) {
                imeVisible = visible
                readerView?.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('transight:native-ime', {detail:$visible}))", null
                )
            }
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(content)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val view = readerView
                if (view == null) {
                    moveTaskToBack(true)
                    return
                }
                view.evaluateJavascript("window.transightHandleAndroidBack?.() === true") { handled ->
                    if (handled != "true" && !isFinishing) moveTaskToBack(true)
                }
            }
        })
    }

    override fun onWebViewCreate(webView: WebView) {
        readerView = webView
        val selectionContext = BookSelectionContext(webView)
        bookSelectionContext = selectionContext
        webView.addJavascriptInterface(selectionContext, "transightAndroidBookSelection")
    }

    internal fun readerSelectionCallback(
        view: WebView,
        callback: ActionMode.Callback,
        type: Int,
    ): ActionMode.Callback {
        if (view !== readerView || type != ActionMode.TYPE_FLOATING) return callback
        return bookSelectionContext?.wrap(callback) ?: callback
    }
}

internal class BookSelectionContext(private val view: WebView) {
    @Volatile
    private var inBookText = false
    private var activeAction: BookSelectionActionMode? = null

    @Keep
    @JavascriptInterface
    fun setBookSelectionContext(enabled: Boolean) {
        val enteredBookText = enabled && !inBookText
        inBookText = enabled
        if (enteredBookText) {
            view.post {
                if (inBookText) activeAction?.suppressToolbar()
            }
        }
    }

    fun wrap(callback: ActionMode.Callback): ActionMode.Callback = BookSelectionActionMode(callback)

    // Chromium owns the selection lifecycle and handles. Suppress only the floating menu.
    private inner class BookSelectionActionMode(private val delegate: ActionMode.Callback) : ActionMode.Callback2() {
        private var actionMode: ActionMode? = null
        private var suppressed = false

        fun suppressToolbar() {
            val mode = actionMode ?: return
            if (suppressed) return
            suppressed = true
            mode.invalidate()
        }

        override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean {
            if (!delegate.onCreateActionMode(mode, menu)) return false
            actionMode = mode
            activeAction = this
            suppressed = inBookText
            if (suppressed) hideMenuItems(menu)
            return true
        }

        override fun onPrepareActionMode(mode: ActionMode, menu: Menu): Boolean {
            val prepared = delegate.onPrepareActionMode(mode, menu)
            suppressed = suppressed || inBookText
            return (suppressed && hideMenuItems(menu)) || prepared
        }

        override fun onActionItemClicked(mode: ActionMode, item: MenuItem): Boolean =
            delegate.onActionItemClicked(mode, item)

        override fun onDestroyActionMode(mode: ActionMode) {
            actionMode = null
            if (activeAction === this) activeAction = null
            delegate.onDestroyActionMode(mode)
        }

        override fun onGetContentRect(mode: ActionMode, view: View, outRect: Rect) {
            if (delegate is ActionMode.Callback2) {
                delegate.onGetContentRect(mode, view, outRect)
            } else {
                super.onGetContentRect(mode, view, outRect)
            }
            if (suppressed) outRect.set(-1, -1, -1, -1)
        }

        private fun hideMenuItems(menu: Menu): Boolean {
            var changed = false
            for (index in 0 until menu.size()) {
                val item = menu.getItem(index)
                if (item.isVisible) {
                    item.isVisible = false
                    changed = true
                }
            }
            return changed
        }
    }
}
