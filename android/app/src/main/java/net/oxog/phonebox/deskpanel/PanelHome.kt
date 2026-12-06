package net.oxog.phonebox.deskpanel

import android.Manifest
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.*
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

/** The recorder has its own secure origin and can load only its bundled files. The dashboard keeps its legacy origin. */
internal class PanelHome(private val activity: Activity, private val link: AgentLink, private val notify: (String) -> Unit) {
    private val workers = Executors.newFixedThreadPool(6)
    private var dialog: Dialog? = null
    private var pendingPermission = false
    @Volatile private var closed = false
    private val gate = MicGates.of(activity)
    // Privacy on closes the recorder (the listener can run on any thread).
    private val removeGateListener = gate.addListener { on -> if (on) activity.runOnUiThread { closeRecorder() } }

    /** True when the recorder shows; false when it closes. Runs on the main thread. */
    var onRecording: (Boolean) -> Unit = {}

    fun closeRecorder() { dialog?.dismiss() }
    fun destroy() { closed = true; pendingPermission = false; removeGateListener(); closeRecorder(); workers.shutdownNow() }

    fun recorder() {
        if (closed || dialog != null || pendingPermission) return
        if (!gate.canOpen()) {
            android.widget.Toast.makeText(activity, "The microphone is off (privacy).", android.widget.Toast.LENGTH_LONG).show()
            return
        }
        if (Build.VERSION.SDK_INT >= 23 && activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingPermission = true
            activity.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 67)
        } else showRecorder()
    }
    fun permission(granted: Boolean) {
        if (!pendingPermission || closed) return
        pendingPermission = false
        if (granted) showRecorder() else android.widget.Toast.makeText(activity, "Microphone access is required to record.", android.widget.Toast.LENGTH_LONG).show()
    }

    @Suppress("SetJavaScriptEnabled")
    private fun showRecorder() {
        val view = WebView(activity)
        val loader = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(activity)).build()
        val origin = "https://appassets.androidplatform.net"
        val files = setOf("recorder.html", "recorder.js", "recorder.css", "fonts/InstrumentSans.woff2")
        view.settings.apply { javaScriptEnabled = true; allowFileAccess = false; allowContentAccess = false }
        // The page draws its own scrim and sheet over the panel.
        view.setBackgroundColor(Color.TRANSPARENT)
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest) = true
            override fun shouldInterceptRequest(v: WebView, request: WebResourceRequest): WebResourceResponse? {
                if (request.url.toString() in files.map { "$origin/assets/www/$it" })
                    return loader.shouldInterceptRequest(request.url)
                return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(byteArrayOf()))
            }
        }
        view.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(req: PermissionRequest) {
                if (gate.canOpen() && dialog?.isShowing == true && req.origin.toString().trimEnd('/') == origin &&
                    req.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) req.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                else req.deny()
            }
        }
        var alive = true
        view.addJavascriptInterface(object {
            @JavascriptInterface fun send(id: String, mime: String, data: String) {
                if (data.length > 2_670_000 || mime.substringBefore(';') !in setOf("audio/webm", "audio/ogg", "audio/mp4")) return
                val bytes = runCatching { Base64.decode(data, Base64.DEFAULT) }.getOrNull() ?: return
                post("intercom", id, mime, bytes) { json ->
                    if (alive) view.evaluateJavascript("window.uploadReceipt($json)", null)
                }
            }
            @JavascriptInterface fun close() { activity.runOnUiThread { if (alive) dialog?.dismiss() } }
        }, "Recorder")
        // A clear window over the whole panel, with the panel's hidden system bars. It is not focusable while it shows,
        // so Android does not show the bars again; then it takes focus for the Back key.
        dialog = Dialog(activity, android.R.style.Theme_Translucent_NoTitleBar_Fullscreen).apply {
            setContentView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            setCancelable(true)
            window?.let { w ->
                w.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
                w.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
                w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                w.addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
                if (Build.VERSION.SDK_INT >= 28)
                    w.attributes = w.attributes.apply { layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES }
                @Suppress("DEPRECATION")
                w.decorView.systemUiVisibility = activity.window.decorView.systemUiVisibility or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                    View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_FULLSCREEN
            }
            setOnDismissListener {
                alive = false
                dialog = null
                view.removeJavascriptInterface("Recorder")
                (view.parent as? ViewGroup)?.removeView(view)
                view.destroy()
                onRecording(false)
            }
            show()
            onRecording(true) // the page opens the microphone only after it loads
            window?.clearFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
        }
        view.loadUrl("$origin/assets/www/recorder.html")
    }

    private fun post(kind: String, id: String, mime: String, bytes: ByteArray, done: (String) -> Unit) {
        if (closed || runCatching { UUID.fromString(id).toString() }.getOrNull() != id) return
        workers.execute {
            val result = runCatching {
                val reply = link.request("POST", "/api/panel-home/$kind?id=$id", bytes, mime, 23000)
                val obj = reply.body.bufferedReader().use { JSONObject(it.readText()) }
                if (reply.code !in 200..299 && !obj.has("error")) obj.put("error", "Request failed (HTTP ${reply.code}).")
                obj
            }.getOrElse { JSONObject().put("error", "Could not confirm delivery. Check the laptop or speaker.") }
            activity.runOnUiThread { if (!closed) done(result.toString()) }
        }
    }

    /**
     * A request to the voice assistant (POST /api/panel-home/assistant). The laptop answers 202 with the turn id; the
     * reply comes as stream events. The WebView cannot send a request body through the panel's own requests.
     */
    fun ask(id: String, mode: String, conversation: String, json: String) {
        if (closed || json.length > 16_000 || mode !in setOf("review", "direct")) return
        if (runCatching { UUID.fromString(id).toString() }.getOrNull() != id) return
        if (runCatching { UUID.fromString(conversation).toString() }.getOrNull() != conversation) return
        workers.execute {
            val result = runCatching {
                val reply = link.request("POST", "/api/panel-home/assistant?id=$id&mode=$mode&conv=$conversation",
                    json.toByteArray(), "application/json", 10000)
                val text = reply.body.bufferedReader().use { it.readText() }
                val obj = runCatching { JSONObject(text) }.getOrElse { JSONObject() }
                obj.put("status", reply.code)
                if (reply.code !in 200..299 && !obj.has("error")) obj.put("error", "Request failed (HTTP ${reply.code}).")
                obj
            }.getOrElse { JSONObject().put("error", "The laptop did not answer. Check that it is awake.") }
            activity.runOnUiThread { if (!closed) notify("window.onHomeAssistantResult?.(${JSONObject.quote(id)},$result)") }
        }
    }

    fun voice(id: String, json: String) {
        if (json.length <= 6000) post("voice", id, "application/json", json.toByteArray()) { result ->
            notify("window.onHomeVoiceResult?.(${JSONObject.quote(id)},$result)")
        }
    }

    // Only HTTPS service roots on the configured Tailscale host, with no credentials, redirects or cookies.
    private fun address(raw: String): URL? = runCatching { URL(raw) }.getOrNull()?.takeIf {
        it.protocol == "https" && it.host.endsWith(".ts.net") && it.userInfo == null &&
            it.query == null && it.ref == null && it.path in setOf("", "/", "/intercom/")
    }
    fun probe(generation: Int, json: String) {
        if (closed || json.length > 4000) return
        val services = runCatching { JSONObject(json) }.getOrNull() ?: return
        val host = address(services.optString("control"))?.host ?: return
        for (id in listOf("control", "assistant", "intercom", "dev", "cadence", "plan")) {
            val url = address(services.optString(id))?.takeIf { it.host == host } ?: continue
            workers.execute {
                fun status(method: String): Int {
                    val connection = url.openConnection() as HttpsURLConnection
                    return try {
                        connection.instanceFollowRedirects = false
                        connection.requestMethod = method
                        connection.connectTimeout = 2200
                        connection.readTimeout = 2400
                        connection.useCaches = false
                        connection.responseCode
                    } finally { connection.disconnect() }
                }
                val code = runCatching { status("HEAD").let { if (it == 405 || it == 501) status("GET") else it } }.getOrDefault(0)
                activity.runOnUiThread { if (!closed) notify("window.onHomeService?.($generation,'$id',$code)") }
            }
        }
    }
    fun open(raw: String) { address(raw)?.let { runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(it.toString()))) } } }
}
