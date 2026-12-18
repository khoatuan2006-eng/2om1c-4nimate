import sys
import json
import time
import requests
from pathlib import Path
from capcut_tts_api.client import CapCutClient

def main():
    try:
        raw_input = sys.stdin.read().strip()
        if not raw_input and len(sys.argv) > 1:
            raw_input = sys.argv[1]

        data = json.loads(raw_input)
        text = data.get("text", "").strip()
        voice = data.get("voice", "Mai")
        resource_id = data.get("resource_id")
        rate = str(data.get("rate", "1.0"))
        language = data.get("language", "vi-VN")
        output_file = data.get("outputFile")

        if not text or not output_file:
            print(json.dumps({"error": "Thiếu text hoặc outputFile"}))
            sys.exit(1)

        client = CapCutClient()
        task_res = client.create_tts_task(
            texts=[text],
            voice=voice,
            resource_id=resource_id,
            rate=rate,
        )

        tasks = (task_res.get("data") or {}).get("tasks") or []
        if not tasks:
            print(json.dumps({"error": f"Không tạo được task CapCut: {task_res}"}))
            sys.exit(1)

        task_id = tasks[0]["id"]
        token = tasks[0]["token"]

        # Allow long cues to finish; the Node provider has a 120s outer timeout.
        speech_url = None
        duration_ms = None
        last_status = None
        for _ in range(120):
            time.sleep(0.5)
            query_res = client.query_tts_task(task_id, token)
            query_tasks = (query_res.get("data") or {}).get("tasks") or []
            if not query_tasks:
                continue
            t = query_tasks[0]
            status = t.get("status")
            last_status = status
            if status in ("succeed", "success"):
                payload_str = t.get("payload", "{}")
                try:
                    payload = json.loads(payload_str) if isinstance(payload_str, str) else payload_str
                    audio_subtitles = payload.get("audio_subtitles") or []
                    if audio_subtitles:
                        speech_url = audio_subtitles[0].get("speech_url")
                        duration_ms = audio_subtitles[0].get("duration")
                except Exception as e:
                    pass
                break
            elif status == "failed":
                print(json.dumps({"error": f"CapCut task thất bại: {t}"}))
                sys.exit(1)

        if not speech_url:
            print(json.dumps({"error": "Không tìm thấy speech_url; trạng thái cuối: " + str(last_status)}))
            sys.exit(1)

        # Download speech audio to output_file
        resp = requests.get(speech_url, timeout=30)
        if resp.status_code != 200:
            print(json.dumps({"error": f"Lỗi tải audio từ ByteDance CDN: {resp.status_code}"}))
            sys.exit(1)

        Path(output_file).parent.mkdir(parents=True, exist_ok=True)
        with open(output_file, "wb") as f:
            f.write(resp.content)

        print(json.dumps({
            "success": True,
            "provider": "capcut_bytedance",
            "providerJobId": task_id,
            "voice": voice,
            "resource_id": resource_id,
            "rate": rate,
            "language": language,
            "outputFile": output_file,
            "durationSec": (duration_ms / 1000.0) if duration_ms else None
        }))

    except Exception as e:
        print(json.dumps({"error": str(e)}))
        sys.exit(1)

if __name__ == "__main__":
    main()
