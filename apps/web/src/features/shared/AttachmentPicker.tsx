import { useState } from 'react';
import type { AppContext } from '../../app/routeTypes';
import type { AttachmentRef } from '@shanjian/core/domain/types';
import { saveAttachment } from '@shanjian/core/application/recovery/attachmentService';
import { bi, DataState, Field, useAction, useData } from './ui';
export function AttachmentPicker({ app, value, onChange, onBusyChange }: { app: AppContext; value: AttachmentRef[]; onChange: (refs: AttachmentRef[]) => void; onBusyChange: (busy: boolean) => void }) {
  const [file, setFile] = useState<File | null>(null); const action = useAction(app);
  const state = useData(app, async () => (await app.repository.readSpaceSnapshot(app.space!.id)).attachments);
  return <section className="full attachment-picker"><h2>{bi(app, '附件与照片（选填）', 'Attachments and photos (optional)')}</h2><p className="muted">{bi(app, '文件先保存到本机附件库，关联随本表单确认后生效。仅添加你有权保留的内容。', 'Files are saved to the local library first. Links take effect when this form is confirmed. Only add content you have rights to keep.')}</p>
    <Field label={bi(app, '选择附件或照片', 'Choose an attachment or photo')}><input type="file" onChange={event => { setFile(event.target.files?.[0] ?? null); action.reset(); }} /></Field><button type="button" className="button secondary" disabled={action.busy || !file} onClick={() => { if (file) void action.execute({ name: file.name, size: file.size, modified: file.lastModified }, async id => { onBusyChange(true); try { const ref = await saveAttachment(app.repository, app.space!.id, file, id); onChange([...value.filter(item => item.id !== ref.id), ref]); setFile(null); } finally { onBusyChange(false); } }); }}>{bi(app, '保存附件并选中', 'Save and select attachment')}</button>{action.status}
    {state.error || !state.data ? <DataState app={app} {...state} /> : state.data.map(item => <label className="check-row" key={item.id}><input type="checkbox" checked={value.some(ref => ref.id === item.id)} onChange={event => onChange(event.target.checked ? [...value, { id: item.id, name: item.name, mime: item.mime, size: item.size, sha256: item.sha256 }] : value.filter(ref => ref.id !== item.id))} />{item.name} · {item.size} B</label>)}
  </section>;
}
