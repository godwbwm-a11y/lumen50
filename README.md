# LUMEN 50

갤럭시 S24+의 후면 카메라를 사용하는 촬영 전용 PWA입니다.

Chrome에서 배포된 HTTPS 주소를 열고 카메라 접근을 허용합니다. 피사체를 터치하고 셔터를 누르면 사진에 색감과 심도 효과가 적용됩니다. 저장 버튼으로 JPEG를 다운로드합니다.

- P는 플라나 50mm ƒ/1.4, S는 클래식 50mm ƒ/1.2의 느낌을 참고한 가상 렌즈입니다.
- 메인 카메라 24mm 환산을 가정하며 기기의 줌 지원에 따라 중앙 크롭을 병용합니다.
- 경량 AI는 합성 장면으로 학습한 내장 모델입니다. 정밀 AI는 jsDelivr에서 ONNX Runtime Web을, Hugging Face에서 Depth Anything V2 Small 양자화 모델을 가져옵니다. 사진은 브라우저에서 처리합니다.
- 카메라의 초점, 조명과 정지 사진 해상도는 기기와 브라우저에 따라 달라집니다.

## 배포

Netlify는 `node prepare.mjs`로 정밀 모델의 원본 해시를 확인하고 복사한 뒤 `dist`를 배포합니다. 복사에 실패하면 브라우저가 원본 저장소에서 모델을 받습니다. 로컬 테스트에는 `python -m http.server 8080 --directory dist`로 같은 기기의 localhost를 사용합니다.

[Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small) · [ONNX Runtime Web](https://onnxruntime.ai/docs/get-started/with-javascript/web.html)

## 초점과 해상도

- 정밀 AI를 기본으로 사용합니다. 최초 약 40MB를 받으며 연결이 어렵거나 기기 메모리가 부족하면 경량 모드로 전환합니다.
- ‘초점 깊이’는 선택한 거리 앞뒤로 선명한 범위를 조절합니다. ‘깊이’에서 거리 추정 결과를 확인할 수 있습니다.
- 가능한 가장 큰 정지 사진을 요청하고 50mm 구도에 맞춰 자릅니다. 처리 한도는 1,600만 화소입니다. 미리보기만 사용할 수 있으면 사진에 표시되는 해상도 옆에 ‘미리보기 대체’가 나타납니다. 표시는 저장되지 않습니다.
- 주소 끝에 `#depth-check`를 붙이면 카메라 권한 요청 없이 내장 이미지로 심도 효과를 시험할 수 있습니다.
