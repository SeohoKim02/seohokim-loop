import type { TextAttachment } from '../providers/text-attachments.ts';

// The view imports nothing but its data type: the translator is handed in, and without one the Korean text is shown.
type Translate = (text: string, ...values: (string | number)[]) => string;
const plain: Translate = (text, ...values) => text.replace(/\{(\d)\}/g, (_match: string, index: string) => String(values[Number(index)]));

export function AttachmentPreview({ file, onClose, t = plain }: { file: TextAttachment; onClose: () => void; t?: Translate }) {
  return <section id="attachment-preview" className="attachment-preview card" aria-labelledby="attachment-preview-title"
    data-testid="attachment-preview" data-attachment-id={file.id}>
    <div className="attachment-preview-heading">
      <div>
        <h3 id="attachment-preview-title">{file.name}</h3>
        <p>{file.type.toUpperCase()} · {t('{0}자 · 읽기 전용', file.text.length.toLocaleString())}</p>
      </div>
      <button type="button" className="secondary-button" onClick={onClose}>{t('미리보기 닫기')}</button>
    </div>
    {file.type === 'pdf' && <p className="attachment-preview-note">{t('PDF에서 추출된 텍스트입니다. 표, 수식, 이미지, 문단 배치는 원본과 다를 수 있습니다. 스캔 PDF의 OCR은 지원하지 않습니다.')}</p>}
    <pre className="attachment-preview-text" tabIndex={0} aria-label={t('{0} 첨부 내용', file.name)}>{file.text}</pre>
  </section>;
}
