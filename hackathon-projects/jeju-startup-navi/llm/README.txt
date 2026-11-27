로컬 소형 LLM(선택) 설치 방법

[인터넷 되는 PC]
  1) https://ollama.com 에서 Ollama 설치
  2) 명령창: ollama pull qwen2.5:3b
  3) run.bat 실행 → 왼쪽 설정에서 "로컬 소형 LLM (Ollama)" 선택

[인터넷 없는 PC(센터 폐쇄망)]
  1) 인터넷 되는 PC에서 Ollama 설치 파일과
     Hugging Face "Qwen/Qwen2.5-3B-Instruct-GGUF" 의 qwen2.5-3b-instruct-q4_k_m.gguf(약 2.1GB)를 받아 USB로 옮김
  2) 이 폴더(llm)에 gguf 파일을 넣고 명령창에서:
       cd llm
       ollama create qwen2.5:3b -f Modelfile
  3) run.bat 실행 → "로컬 소형 LLM (Ollama)" 선택

* 모델 파일은 용량 때문에 제출물에 포함하지 않았습니다(Apache-2.0 라이선스).
* 개발 환경에서 이 방법(2)으로 만든 모델로 20개 질문을 실제 실행해 검증했습니다(docs/LLM_TEST_RESULTS.md).
