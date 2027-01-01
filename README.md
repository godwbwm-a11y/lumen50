# LUMEN 50

갤럭시 S24+의 후면 카메라를 사용하는 촬영 전용 PWA입니다.

Chrome에서 배포된 HTTPS 주소를 열고 카메라 접근을 허용합니다. 피사체를 터치하고 셔터를 누르면 사진에 색감과 심도 효과가 적용됩니다. 저장 버튼으로 JPEG를 다운로드합니다.

- P는 플라나 50mm ƒ/1.4, S는 클래식 50mm ƒ/1.2의 느낌을 참고한 가상 렌즈입니다.
- 메인 카메라 24mm 환산을 가정하며 기기의 줌 지원에 따라 중앙 크롭을 병용합니다.
- 경량 AI는 합성 장면으로 학습한 내장 모델입니다. 정밀 AI는 jsDelivr에서 ONNX Runtime Web을, Hugging Face에서 Depth Anything V2 Small 양자화 모델을 가져옵니다. 사진은 브라우저에서 처리합니다.
- 카메라의 초점, 조명과 정지 사진 해상도는 기기와 브라우저에 따라 달라집니다.

## 배포

Netlify에서 기본 브랜치의 `dist`를 빌드 명령 없이 배포합니다. 로컬 테스트에는 `python -m http.server 8080 --directory dist`로 같은 기기의 localhost를 사용합니다.

[Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small) · [ONNX Runtime Web](https://onnxruntime.ai/docs/get-started/with-javascript/web.html)
