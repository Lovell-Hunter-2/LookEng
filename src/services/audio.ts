let currentAudio: HTMLAudioElement | null = null;

export function speakText(text: string, accent: 'uk' | 'us' = 'us'): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = accent === 'uk' ? 'en-GB' : 'en-US';
    utterance.rate = 0.95;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speechSynthesis errors in restricted environments
  }
}

export async function playPronunciation(
  audioUrl: string | null | undefined,
  fallbackText: string,
  accent: 'uk' | 'us' = 'us'
): Promise<void> {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.currentTime = 0;
    } catch {
      // ignore
    }
    currentAudio = null;
  }

  if (audioUrl && typeof Audio !== 'undefined') {
    try {
      const audio = new Audio(audioUrl);
      currentAudio = audio;
      await audio.play();
      return;
    } catch {
      // Fall back to speechSynthesis
    }
  }

  speakText(fallbackText, accent);
}
