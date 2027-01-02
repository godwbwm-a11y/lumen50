# LUMEN 50 · 3.0

Galaxy S24+의 Chrome에서 사용하기 위한 카메라 및 사진 편집 PWA입니다. HTTPS 환경에서 후면 카메라를 허용하거나 갤러리에서 사진을 선택합니다. 공유 주소는 https://lumen50.netlify.app/#start 입니다.

- 실시간 미리보기는 자체 합성 데이터로 학습한 경량 심도 모델과 두 단계의 캔버스 흐림을 사용합니다. 최종 결과는 별도로 원형 보케를 계산합니다. 실제 거리 측정이나 하드웨어 조리개가 아닙니다.
- 50mm 기준 가상 조리개 F1.4, F1.7, F2, F2.4, F2.8, F4, F8을 지원합니다. Portrait L은 Summilux-M 50mm ASPH.에서 영감을 받았습니다. 공식 제조사와 무관합니다.
- 갤러리 입력은 원래 구도를 보존합니다. 메모리 보호를 위해 최대 1600만 화소, 긴 변 8192픽셀로 제한합니다. JPEG로 내보냅니다.
- 정밀 모드는 Depth Anything V2 Small의 ONNX Community 버전(Apache 2.0)과 ONNX Runtime Web 1.22.0(MIT)을 이용합니다. 모델과 런타임은 Netlify 빌드에서 원본과 고지문을 함께 받습니다. 이용자 기기에서는 동일 출처로만 요청합니다. 자세한 출처와 이용 조건은 dist/about.html과 prepare.mjs에 있습니다.
- Netlify에서 node prepare.mjs 실행 후 dist 폴더를 배포합니다. 로컬 실행은 빌드 후 python -m http.server 8080 --directory dist 명령을 이용합니다.
- #depth-check 와 #n-digital 은 내장 이미지로 현상을 확인합니다. #live-check 는 카메라 권한 없이 예시 이미지로 실시간 미리보기를 확인합니다.
