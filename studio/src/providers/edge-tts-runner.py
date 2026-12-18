import sys
import json
import asyncio
import edge_tts

async def main():
    try:
        raw_input = sys.stdin.read().strip()
        if not raw_input and len(sys.argv) > 1:
            raw_input = sys.argv[1]

        data = json.loads(raw_input)
        text = data.get("text", "").strip()
        voice = data.get("voice", "vi-VN-NamMinhNeural")
        rate = data.get("rate", "+0%")
        pitch = data.get("pitch", "+0Hz")
        output_file = data.get("outputFile")

        if not text or not output_file:
            print(json.dumps({"error": "Thiếu text hoặc outputFile"}))
            sys.exit(1)

        communicate = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
        await communicate.save(output_file)

        print(json.dumps({"success": True, "outputFile": output_file, "voice": voice}))
    except Exception as e:
        print(json.dumps({"error": str(e)}))
        sys.exit(1)

if __name__ == "__main__":
    asyncio.run(main())
