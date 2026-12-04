package expo.modules.videocompose

import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.roundToInt

class ComposeActivityVideoOptions : Record {
  /** Part 1 clip; its own audio track is dropped. */
  @Field val part1Uri: String = ""

  /** Part 2 clip, kept with its audio. */
  @Field val part2Uri: String = ""

  /** Personalized greeting, mixed in from the start of Part 1. */
  @Field val greetingUri: String = ""

  /** Freeze-frame of Part 1's last frame appended when the greeting outlasts the clip. */
  @Field val holdMs: Double = 0.0
}

class VideoComposeException(message: String, cause: Throwable? = null) :
  CodedException("ERR_VIDEO_COMPOSE", message, cause)

private data class VideoInfo(
  val durationMs: Long,
  val width: Int,
  val height: Int,
  val frameCount: Int?
)

/**
 * Android side of the activity merge (Part 1 + greeting + Part 2 → one MP4), built on Media3
 * Transformer. Decoding and encoding run on the device's hardware codecs through surfaces, so
 * encoder pixel-format quirks (Snapdragon rejecting planar YUV) and container frame-rate metadata
 * (MIUI's bogus capture rate) never enter the picture. iOS keeps react-native-video-trim.
 */
@OptIn(UnstableApi::class)
class VideoComposeModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val mainHandler = Handler(Looper.getMainLooper())
  private val outputSeq = AtomicInteger(0)

  override fun definition() = ModuleDefinition {
    Name("VideoCompose")

    AsyncFunction("composeActivityVideo") { options: ComposeActivityVideoOptions, promise: Promise ->
      try {
        compose(options, promise)
      } catch (err: Throwable) {
        promise.reject(err as? CodedException ?: VideoComposeException(err.message ?: "compose failed", err))
      }
    }

    AsyncFunction("probe") { uri: String ->
      val info = readVideoInfo(toPath(uri))
      mapOf("durationMs" to info.durationMs.toDouble(), "width" to info.width, "height" to info.height)
    }

    AsyncFunction("verifyFrames") { uri: String, timesMs: List<Double> ->
      verifyFrames(toPath(uri), timesMs)
    }
  }

  private fun compose(options: ComposeActivityVideoOptions, promise: Promise) {
    val part1 = toPath(options.part1Uri)
    val part2 = toPath(options.part2Uri)
    val greeting = toPath(options.greetingUri)
    for (path in listOf(part1, part2, greeting)) {
      if (!File(path).isFile) throw VideoComposeException("missing input $path")
    }

    val part1Info = readVideoInfo(part1)
    val holdMs = options.holdMs.roundToInt().coerceAtLeast(0).toLong()
    val frameRate = part1Info.frameCount
      ?.takeIf { it > 0 && part1Info.durationMs > 0 }
      ?.let { (it * 1000.0 / part1Info.durationMs).roundToInt() }
      ?.takeIf { it in 10..60 }
      ?: 25

    val workDir = File(context.cacheDir, "video-compose").apply { mkdirs() }
    val stamp = "${System.currentTimeMillis()}_${outputSeq.incrementAndGet()}"
    val output = File(workDir, "$stamp.mp4")
    val holdFrame = if (holdMs > 0) writeLastFrame(part1, part1Info, File(workDir, "${stamp}_hold.png")) else null

    val mainItems = mutableListOf(
      EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(File(part1))))
        .setRemoveAudio(true)
        .build()
    )
    if (holdFrame != null) {
      mainItems.add(
        EditedMediaItem.Builder(
          MediaItem.Builder()
            .setUri(Uri.fromFile(holdFrame))
            .setMimeType(MimeTypes.IMAGE_PNG)
            .setImageDurationMs(holdMs)
            .build()
        )
          .setFrameRate(frameRate)
          .build()
      )
    }
    mainItems.add(EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(File(part2)))).build())

    // Sequence 1 carries the picture plus Part 2's narration (silence under Part 1 and the hold);
    // sequence 2 is the greeting alone, mixed in from t = 0.
    val video = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO, C.TRACK_TYPE_VIDEO))
      .addItems(mainItems)
      .build()
    val voice = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO))
      .addItem(EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(File(greeting)))).build())
      .build()
    val composition = Composition.Builder(video, voice)
      .setEffects(
        Effects(
          emptyList(),
          // Part 2 may be authored at another size or pixel aspect; render both at Part 1's frame.
          listOf(Presentation.createForWidthAndHeight(part1Info.width, part1Info.height, Presentation.LAYOUT_SCALE_TO_FIT))
        )
      )
      .build()

    val settled = AtomicBoolean(false)
    fun cleanup() {
      holdFrame?.delete()
    }

    var transformer: Transformer? = null

    // expo-video sizes its view from the stored frame and ignores the rotation flag, so the output
    // must be stored upright. Media3 rotates portrait input to landscape by default (wider encoder
    // support); encode portrait first and fall back to rotated only if the encoder refuses.
    fun startExport(portrait: Boolean) {
      val next = Transformer.Builder(context)
        .setPortraitEncodingEnabled(portrait)
        .setVideoMimeType(MimeTypes.VIDEO_H264)
        .setAudioMimeType(MimeTypes.AUDIO_AAC)
        .addListener(object : Transformer.Listener {
          override fun onCompleted(composition: Composition, exportResult: ExportResult) {
            if (!settled.compareAndSet(false, true)) return
            cleanup()
            try {
              val result = readVideoInfo(output.absolutePath)
              promise.resolve(
                mapOf(
                  "outputPath" to Uri.fromFile(output).toString(),
                  "duration" to result.durationMs.toDouble(),
                  "part1DurationMs" to (part1Info.durationMs + holdMs).toDouble()
                )
              )
            } catch (err: Throwable) {
              output.delete()
              promise.reject(VideoComposeException("export produced an unreadable file", err))
            }
          }

          override fun onError(
            composition: Composition,
            exportResult: ExportResult,
            exportException: ExportException
          ) {
            if (settled.get()) return
            output.delete()
            if (portrait) {
              Log.w(TAG, "portrait export failed (${exportException.errorCodeName}); retrying rotated", exportException)
              mainHandler.post { if (!settled.get()) startExport(portrait = false) }
              return
            }
            if (!settled.compareAndSet(false, true)) return
            Log.e(TAG, "export failed", exportException)
            cleanup()
            promise.reject(
              VideoComposeException("export failed (${exportException.errorCodeName}): ${describe(exportException.cause ?: exportException)}", exportException)
            )
          }
        })
        .build()
      transformer = next
      try {
        next.start(composition, output.absolutePath)
      } catch (err: Throwable) {
        Log.e(TAG, "export could not start", err)
        if (settled.compareAndSet(false, true)) {
          cleanup()
          promise.reject(VideoComposeException("export could not start: ${describe(err)}", err))
        }
      }
    }

    mainHandler.post {
      startExport(portrait = true)
      if (settled.get()) return@post
      mainHandler.postDelayed({
        if (settled.compareAndSet(false, true)) {
          transformer?.cancel()
          cleanup()
          output.delete()
          promise.reject(VideoComposeException("export timed out"))
        }
      }, EXPORT_TIMEOUT_MS)
    }
  }

  private fun writeLastFrame(path: String, info: VideoInfo, target: File): File {
    val retriever = MediaMetadataRetriever()
    try {
      retriever.setDataSource(path)
      val frame: Bitmap? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && info.frameCount != null && info.frameCount > 0) {
          retriever.getFrameAtIndex(info.frameCount - 1)
        } else {
          retriever.getFrameAtTime((info.durationMs - 1).coerceAtLeast(0) * 1000, MediaMetadataRetriever.OPTION_CLOSEST)
        }
      frame ?: throw VideoComposeException("could not read Part 1's last frame")
      FileOutputStream(target).use { frame.compress(Bitmap.CompressFormat.PNG, 100, it) }
      frame.recycle()
      return target
    } finally {
      retriever.release()
    }
  }

  private fun readVideoInfo(path: String): VideoInfo {
    val retriever = MediaMetadataRetriever()
    try {
      retriever.setDataSource(path)
      if (retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) != "yes") {
        throw VideoComposeException("$path has no video track")
      }
      val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
      if (durationMs <= 0) throw VideoComposeException("$path has no duration")
      var width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
      var height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
      val rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
      if (rotation == 90 || rotation == 270) width = height.also { height = width }
      if (width <= 0 || height <= 0) throw VideoComposeException("$path has no frame size")
      val frameCount =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)?.toIntOrNull()
        } else {
          null
        }
      // H.264 encoders need even dimensions.
      return VideoInfo(durationMs, width and 1.inv(), height and 1.inv(), frameCount)
    } catch (err: CodedException) {
      throw err
    } catch (err: Throwable) {
      throw VideoComposeException("could not read $path", err)
    } finally {
      retriever.release()
    }
  }

  /** Decodes a small frame at each offset, so a container-valid but broken bitstream is caught. */
  private fun verifyFrames(path: String, timesMs: List<Double>) {
    val retriever = MediaMetadataRetriever()
    try {
      retriever.setDataSource(path)
      for (time in timesMs) {
        val timeUs = time.coerceAtLeast(0.0).toLong() * 1000
        val frame =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            retriever.getScaledFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST, 64, 64)
          } else {
            retriever.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST)
          }
        frame ?: throw VideoComposeException("could not decode a frame at ${time.toLong()}ms")
        frame.recycle()
      }
    } catch (err: CodedException) {
      throw err
    } catch (err: Throwable) {
      throw VideoComposeException("could not decode $path", err)
    } finally {
      retriever.release()
    }
  }

  /** The error plus its first frames, so the JS log alone identifies device-specific failures. */
  private fun describe(err: Throwable): String {
    val root = generateSequence(err) { it.cause }.last()
    val frames = root.stackTrace.take(6).joinToString(" < ") { "${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" }
    return if (root === err) "$err @ $frames" else "$err; root $root @ $frames"
  }

  private fun toPath(uri: String): String =
    if (uri.startsWith("file://")) Uri.parse(uri).path ?: uri.removePrefix("file://") else uri

  companion object {
    private const val EXPORT_TIMEOUT_MS = 180_000L
    private const val TAG = "VideoCompose"
  }
}
