package dev.hermes.bot

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder

/**
 * Keeps the process alive while the gateway socket is open.
 *
 * Android freezes a background app within seconds of the screen going off, and
 * the websocket dies with it: a turn that was running keeps running on the
 * gateway, but nothing on the phone is listening when the answer lands. A
 * foreground service is the only thing the platform allows here, and it costs a
 * notification that cannot be dismissed while the link is up.
 *
 * The service does not own the socket: the Rust side does, and the page drives
 * it. This only asks the system not to freeze the process. MainActivity starts
 * and stops it on the main thread. Rust only calls those activity methods, so
 * a worker thread never has to look this class up.
 *
 * minSdk is 26, so `NotificationChannel` and `startForegroundService` need no
 * version guard.
 */
class KeepAliveService : Service() {
  companion object {
    private const val CHANNEL_ID = "hermes-bot-link"
    private const val NOTIFICATION_ID = 7421

    /** Called on the main thread from [MainActivity] when a gateway connection opens. */
    @JvmStatic
    fun start(context: Context) {
      val intent = Intent(context, KeepAliveService::class.java)
      context.startForegroundService(intent)
    }

    /** Called on the main thread from [MainActivity] when the connection is closed on purpose. */
    @JvmStatic
    fun stop(context: Context) {
      context.stopService(Intent(context, KeepAliveService::class.java))
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    startForeground(NOTIFICATION_ID, buildNotification())
    // Not sticky: if the system kills the process anyway, the socket is gone and
    // a restarted service could only show a notification that lies about being
    // connected. The app reconnects when it is opened again.
    return START_NOT_STICKY
  }

  private fun buildNotification(): Notification {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val channel =
      NotificationChannel(CHANNEL_ID, "Connection", NotificationManager.IMPORTANCE_LOW)
    channel.setShowBadge(false)
    manager.createNotificationChannel(channel)

    val launch = packageManager.getLaunchIntentForPackage(packageName)
    val pending =
      launch?.let {
        PendingIntent.getActivity(
          this,
          0,
          it,
          PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
      }

    val builder =
      Notification.Builder(this, CHANNEL_ID)
        .setContentTitle(getString(R.string.app_name))
        .setContentText("Connected to your gateway")
        .setSmallIcon(applicationInfo.icon)
        .setOngoing(true)
        .setShowWhen(false)

    if (pending != null) builder.setContentIntent(pending)
    return builder.build()
  }
}
