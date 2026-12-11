"""Local word timestamps for one narration file (Bước 2: word-level audio sync).

Usage: python align-words.py --audio <file> [--model small] [--language vi]  (story text on stdin, optional)
Prints {"words": [{"w": str, "start": float, "end": float}, ...]} in seconds.

Never downloads anything: the faster-whisper model must already be in the local cache
(local_files_only=True). If it is missing the script exits with an explanation; fetching a model is a
separate, user-approved step.
"""
import argparse
import json
import sys


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--model", default="small")
    ap.add_argument("--language", default="vi")
    args = ap.parse_args()
    text = sys.stdin.read().strip() if not sys.stdin.isatty() else ""
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        print("faster-whisper chưa được cài", file=sys.stderr)
        return 2
    try:
        model = WhisperModel(args.model, device="cpu", compute_type="int8", local_files_only=True)
    except Exception as exc:  # model not cached locally
        print(f"Chưa có model faster-whisper '{args.model}' trong cache cục bộ ({exc}). "
              "Tải model là bước riêng cần người dùng cho phép.", file=sys.stderr)
        return 3
    segments, _ = model.transcribe(args.audio, language=args.language, word_timestamps=True,
                                   initial_prompt=text[:200] or None, vad_filter=False)
    words = [{"w": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)}
             for s in segments for w in (s.words or []) if w.word.strip()]
    print(json.dumps({"words": words}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
