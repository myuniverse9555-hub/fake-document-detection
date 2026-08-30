# Browser ONNX OCR

The application uses the real `Xenova/trocr-small-printed` ONNX model through `@huggingface/transformers`. The weights download on first OCR use and are cached by the browser; inference runs through ONNX Runtime Web.

Tesseract.js remains an explicitly labelled fallback if the model cannot load. TrOCR is a printed-text OCR model, not a complete passport security validator or LayoutLMv3 field parser. Document template checks, MRZ parsing, NFC signatures and fraud decisions still need their own validated services/models.

Do not treat OCR output or a demo score as an identity decision.
