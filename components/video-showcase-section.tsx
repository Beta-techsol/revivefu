"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Pause, Play } from "lucide-react"

const SHOWCASE_VIDEO_SRC =
  "https://hebbkx1anhila5yf.public.blob.vercel-storage.com/showcase-jVlh9kOxz3TwONQq7pv0DenjRf4Cyo.mp4"
const LOOP_START_SECONDS = 2
const LOOP_END_OFFSET_SECONDS = 8
const MIN_DURATION_FOR_CUSTOM_LOOP = LOOP_START_SECONDS + LOOP_END_OFFSET_SECONDS + 2

export function VideoShowcaseSection() {
  const sectionRef = useRef<HTMLElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const playPromiseRef = useRef<Promise<void> | null>(null)
  const isInViewRef = useRef(false)
  const userPausedRef = useRef(false)
  const hasInitialSeekedRef = useRef(false)
  const isMountedRef = useRef(true)

  const [isVideoLoaded, setIsVideoLoaded] = useState(false)
  const [isVideoPlaying, setIsVideoPlaying] = useState(false)
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)
  const [hasError, setHasError] = useState(false)

  const attemptPlay = useCallback((isUserInitiated = false) => {
    const video = videoRef.current
    if (!video) return
    if (!isUserInitiated && (userPausedRef.current || !isInViewRef.current || document.hidden)) {
      return
    }
    if (!video.paused && !video.ended) {
      return
    }
    if (playPromiseRef.current) {
      return
    }

    // Ensure muted/playsInline before attempting autoplay so mobile & desktop Chrome allow playback
    video.defaultMuted = true
    video.muted = true
    video.playsInline = true

    const promise = video.play()
    if (promise === undefined) {
      return
    }

    playPromiseRef.current = promise
    promise
      .then(() => {
        if (!isMountedRef.current) return
        setAutoplayBlocked(false)
        setIsVideoPlaying(true)
        if (!isUserInitiated && (userPausedRef.current || !isInViewRef.current || document.hidden)) {
          video.pause()
        }
      })
      .catch((error: DOMException | Error) => {
        if (!isMountedRef.current) return
        if (error.name === "AbortError") {
          return
        }
        if (error.name === "NotAllowedError") {
          setAutoplayBlocked(true)
          setIsVideoPlaying(false)
          return
        }
        console.error("Video play failed:", error)
      })
      .finally(() => {
        if (playPromiseRef.current === promise) {
          playPromiseRef.current = null
        }
      })
  }, [])

  const pauseVideo = useCallback((isUserInitiated = false) => {
    const video = videoRef.current
    if (isUserInitiated) {
      userPausedRef.current = true
    }
    if (!video || video.paused) {
      return
    }
    video.pause()
  }, [])

  useEffect(() => {
    isMountedRef.current = true
    const video = videoRef.current
    const section = sectionRef.current
    if (!video || !section) return

    // Configure DOM properties once for cross-browser autoplay compatibility (without calling video.load())
    video.defaultMuted = true
    video.muted = true
    video.playsInline = true
    video.loop = false

    const applyInitialSeek = () => {
      if (hasInitialSeekedRef.current) return
      const duration = video.duration
      if (!Number.isFinite(duration) || duration <= 0) return
      hasInitialSeekedRef.current = true
      if (duration > MIN_DURATION_FOR_CUSTOM_LOOP && video.currentTime < LOOP_START_SECONDS - 0.1) {
        try {
          video.currentTime = LOOP_START_SECONDS
        } catch {
          // Ignore seek errors before media is seekable
        }
      }
    }

    const handleLoadedMetadata = () => {
      applyInitialSeek()
      if (video.readyState >= 2) {
        setIsVideoLoaded(true)
      }
    }

    const handleLoadedData = () => {
      setIsVideoLoaded(true)
    }

    const handleCanPlay = () => {
      setIsVideoLoaded(true)
      if (isInViewRef.current && !userPausedRef.current && !document.hidden) {
        attemptPlay(false)
      }
    }

    const handlePlaying = () => {
      setIsVideoLoaded(true)
      setIsVideoPlaying(true)
      setAutoplayBlocked(false)
      setHasError(false)
    }

    const handlePause = () => {
      setIsVideoPlaying(false)
    }

    const handleTimeUpdate = () => {
      if (video.seeking) return
      const duration = video.duration
      if (
        Number.isFinite(duration) &&
        duration > MIN_DURATION_FOR_CUSTOM_LOOP &&
        video.currentTime >= duration - LOOP_END_OFFSET_SECONDS
      ) {
        video.currentTime = LOOP_START_SECONDS
      }
    }

    const handleEnded = () => {
      const duration = video.duration
      if (Number.isFinite(duration) && duration > MIN_DURATION_FOR_CUSTOM_LOOP) {
        video.currentTime = LOOP_START_SECONDS
      } else {
        video.currentTime = 0
      }
      if (!userPausedRef.current && isInViewRef.current && !document.hidden) {
        attemptPlay(false)
      }
    }

    const handleError = (e: Event) => {
      console.error("Video error:", e)
      setHasError(true)
      setIsVideoLoaded(true)
      setIsVideoPlaying(false)
    }

    video.addEventListener("loadedmetadata", handleLoadedMetadata)
    video.addEventListener("loadeddata", handleLoadedData)
    video.addEventListener("canplay", handleCanPlay)
    video.addEventListener("playing", handlePlaying)
    video.addEventListener("pause", handlePause)
    video.addEventListener("timeupdate", handleTimeUpdate)
    video.addEventListener("ended", handleEnded)
    video.addEventListener("error", handleError)

    if (video.readyState >= 1) {
      applyInitialSeek()
    }
    if (video.readyState >= 2) {
      setIsVideoLoaded(true)
    }

    // Use hysteresis thresholds so scrolling near an edge never causes play/pause thrashing
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (!entry) return

        if (entry.isIntersecting && entry.intersectionRatio >= 0.25) {
          isInViewRef.current = true
          if (!userPausedRef.current) {
            attemptPlay(false)
          }
        } else if (!entry.isIntersecting || entry.intersectionRatio === 0) {
          isInViewRef.current = false
          if (!video.paused) {
            pauseVideo(false)
          }
        }
      },
      { threshold: [0, 0.25, 0.5] },
    )

    observer.observe(section)

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (!video.paused) {
          pauseVideo(false)
        }
      } else if (isInViewRef.current && !userPausedRef.current) {
        attemptPlay(false)
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange)

    return () => {
      isMountedRef.current = false
      playPromiseRef.current = null
      video.removeEventListener("loadedmetadata", handleLoadedMetadata)
      video.removeEventListener("loadeddata", handleLoadedData)
      video.removeEventListener("canplay", handleCanPlay)
      video.removeEventListener("playing", handlePlaying)
      video.removeEventListener("pause", handlePause)
      video.removeEventListener("timeupdate", handleTimeUpdate)
      video.removeEventListener("ended", handleEnded)
      video.removeEventListener("error", handleError)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      observer.disconnect()
    }
  }, [attemptPlay, pauseVideo])

  const handleTogglePlayback = useCallback(() => {
    const video = videoRef.current
    if (!video || hasError) return

    if (video.paused || video.ended) {
      userPausedRef.current = false
      setAutoplayBlocked(false)
      attemptPlay(true)
    } else {
      pauseVideo(true)
    }
  }, [attemptPlay, hasError, pauseVideo])

  return (
    <section ref={sectionRef} className="relative w-full h-[80vh] overflow-hidden bg-black">
      {/* Add Dancing Script font */}
      <style jsx global>{`
        @import url('https://fonts.googleapis.com/css2?family=Dancing+Script:wght@400;500;600;700&display=swap');
        
        .dancing-font {
          font-family: 'Dancing Script', cursive;
        }

        /* Glass/Mirror effect for text */
        .glass-text {
          background: linear-gradient(
            135deg,
            rgba(255, 255, 255, 0.9) 0%,
            rgba(255, 255, 255, 0.7) 25%,
            rgba(255, 255, 255, 0.5) 50%,
            rgba(255, 255, 255, 0.7) 75%,
            rgba(255, 255, 255, 0.9) 100%
          );
          background-clip: text;
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
          text-shadow: 
            0 0 20px rgba(255, 255, 255, 0.5),
            0 0 40px rgba(255, 255, 255, 0.3),
            0 0 60px rgba(255, 255, 255, 0.2);
          filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.3));
        }

        /* Shimmer animation for glass effect */
        @keyframes shimmer {
          0% {
            background-position: -200% 0;
          }
          100% {
            background-position: 200% 0;
          }
        }

        .shimmer-text {
          background: linear-gradient(
            90deg,
            rgba(255, 255, 255, 0.6) 0%,
            rgba(255, 255, 255, 1) 50%,
            rgba(255, 255, 255, 0.6) 100%
          );
          background-size: 200% 100%;
          background-clip: text;
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
          animation: shimmer 3s ease-in-out infinite;
        }

        /* Fade in animation for video */
        @keyframes fadeIn {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }

        .video-fade-in {
          animation: fadeIn 0.5s ease-in-out;
        }

        /* Pulse animation for play indicator */
        @keyframes pulse {
          0%, 100% {
            opacity: 1;
          }
          50% {
            opacity: 0.5;
          }
        }

        .pulse {
          animation: pulse 2s ease-in-out infinite;
        }
      `}</style>

      {/* Full-screen video background */}
      <video
        ref={videoRef}
        className={`absolute inset-0 w-full h-full object-cover cursor-pointer transition-opacity duration-500 ${isVideoLoaded && !hasError ? "opacity-100 video-fade-in" : "opacity-0"}`}
        muted
        playsInline
        preload="metadata"
        poster="/placeholder.svg?height=1080&width=1920"
        crossOrigin="anonymous"
        onClick={handleTogglePlayback}
        onContextMenu={(e) => e.preventDefault()}
        aria-label="Revive Furniture craftsmanship showcase video"
      >
        <source src={SHOWCASE_VIDEO_SRC} type="video/mp4" />
        Your browser does not support the video tag.
      </video>

      {/* Fallback background image while video loads or if loading fails */}
      {(!isVideoLoaded || hasError) && (
        <div
          className="absolute inset-0 w-full h-full bg-cover bg-center bg-no-repeat"
          style={{
            backgroundImage: "url('/placeholder.svg?height=1080&width=1920')",
          }}
        />
      )}

      {/* Centered text only */}
      <div className="absolute inset-0 flex items-center justify-center z-10 pointer-events-none">
        <div className="text-center">
          <p
            className="dancing-font glass-text shimmer-text"
            style={{
              fontSize: "120px",
              lineHeight: "1.1",
              fontWeight: 700,
              letterSpacing: "0.02em",
            }}
          >
            Crafted
          </p>
        </div>
      </div>

      {/* Loading indicator */}
      {!isVideoLoaded && !hasError && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/20 z-20 pointer-events-none">
          <div className="flex flex-col items-center space-y-4">
            <div className="flex items-center space-x-2">
              <div className="w-3 h-3 bg-white rounded-full animate-pulse"></div>
              <div className="w-3 h-3 bg-white rounded-full animate-pulse" style={{ animationDelay: "0.2s" }}></div>
              <div className="w-3 h-3 bg-white rounded-full animate-pulse" style={{ animationDelay: "0.4s" }}></div>
            </div>
            <p className="text-white text-sm font-medium">Loading video...</p>
          </div>
        </div>
      )}

      {/* Working Play button when video is paused or autoplay is blocked */}
      {isVideoLoaded && !isVideoPlaying && !hasError && (
        <div className="absolute inset-0 flex items-center justify-center z-20 pointer-events-none">
          <button
            type="button"
            onClick={handleTogglePlayback}
            aria-label={autoplayBlocked ? "Play video" : "Resume video"}
            className="pointer-events-auto w-20 h-20 bg-black/60 hover:bg-black/75 transition-colors rounded-full flex items-center justify-center pulse focus:outline-none focus:ring-2 focus:ring-white/80"
          >
            <div className="w-0 h-0 border-l-[20px] border-l-white border-t-[12px] border-t-transparent border-b-[12px] border-b-transparent ml-1"></div>
          </button>
        </div>
      )}

      {/* Subtle corner Play/Pause control for desktop & mobile users */}
      {isVideoLoaded && !hasError && (
        <button
          type="button"
          onClick={handleTogglePlayback}
          aria-label={isVideoPlaying ? "Pause video" : "Play video"}
          className="absolute bottom-5 right-5 z-30 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-colors hover:bg-black/75 focus:outline-none focus:ring-2 focus:ring-white/80"
        >
          {isVideoPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 ml-0.5" />}
        </button>
      )}
    </section>
  )
}
