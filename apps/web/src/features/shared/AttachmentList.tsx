import { useEffect, useState } from 'react';
import type { AppContext } from '../../app/routeTypes';
import type { AttachmentRecord, AttachmentRef } from '@shanjian/core/domain/types';
import { bi, DataState, useData } from './ui';
function LocalFile({ file }: { file: AttachmentRecord }) {
  const [url, setUrl] = useState('');
  useEffect(() => { const next = URL.createObjectURL(file.blob); setUrl(next); return () => URL.revokeObjectURL(next); }, [file.blob]);
  return <div>{url && <>{file.mime.startsWith('image/') && <img className="attachment-photo" src={url} alt={file.name} />}<a href={url} download={file.name}>{file.name} · {file.size} B</a></>}</div>;
}
export function AttachmentList({ app, refs }: { app: AppContext; refs: AttachmentRef[] }) {
  const state = useData(app, async () => { const files = (await app.repository.readSpaceSnapshot(app.space!.id)).attachments; return refs.map(ref => { const file = files.find(item => item.id === ref.id && item.sha256 === ref.sha256); if (!file) throw new Error(`ATTACHMENT_MISSING_OR_CHANGED:${ref.name}:${ref.id}`); return file; }); }, refs.map(ref => ref.id).join(','));
  return <section><h3>{bi(app, '关联附件', 'Linked attachments')}</h3>{state.data && !state.error ? state.data.map(file => <LocalFile key={file.id} file={file} />) : <DataState app={app} {...state} />}</section>;
}
