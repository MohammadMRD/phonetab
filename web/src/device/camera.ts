/** Looking through a camera: `next` asks for one more picture, `stop` ends it and lets go of the camera. */
export interface Watch { next(): void; stop(): void }

/** Where the pictures come from: the browser, unless a test says otherwise */
export interface Lens {
  open(front: boolean): Promise<MediaStream>
  /** The pictures of a stream, one for each call */
  film(stream: MediaStream): Promise<() => Promise<ImageBitmap>>
}

const browser: Lens = {
  // a computer has one camera for both
  open: front => navigator.mediaDevices.getUserMedia({ video: { facingMode: front ? 'user' : 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } }),
  // a video that nobody sees plays it
  async film(stream) {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await video.play()
    return () => createImageBitmap(video)
  },
}

/** Pictures follow each other no closer than this, in ms: 30 a second */
export const PACE = 33

/**
 * Looks through a camera of this computer or phone: the one in front, or the one at the back if there is one. The browser asks its owner first.
 * `take` gets a picture as soon as there is one, and then one after each `next`. Without a picture there is nothing to see any more, and `why` is what the browser said.
 */
export function watch(front: boolean, take: (picture: ImageBitmap | null, why?: unknown) => void, lens: Lens = browser): Watch {
  let stopped = false, stream: MediaStream | null = null, grab: (() => Promise<ImageBitmap>) | null = null, last = -PACE
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    stopped = true
    clearTimeout(timer)
    for (const track of stream?.getTracks() ?? []) track.stop()
    stream = null
  }
  const fail = (why?: unknown) => { if (!stopped) { stop(); take(null, why) } }
  const next = () => {
    if (stopped || !grab) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      last = performance.now()
      grab!().then(picture => (stopped ? picture.close() : take(picture)), fail)
    }, Math.max(0, last + PACE - performance.now()))
  }
  lens.open(front).then(async opened => {
    stream = opened
    // somebody may have stopped it while the browser asked
    if (stopped) return stop()
    for (const track of opened.getTracks()) track.addEventListener('ended', () => fail())
    grab = await lens.film(opened)
    next()
  }).catch(fail)
  return { next, stop }
}
