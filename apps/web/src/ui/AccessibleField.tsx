import { Children, cloneElement, isValidElement, useId } from 'react';
import type { ReactElement, ReactNode } from 'react';
export function AccessibleField({ label, children, full = false }: { label: string; children: ReactNode; full?: boolean }) {
  const generatedId = useId(); const nodes = Children.toArray(children);
  const isControl = (node: ReactNode): node is ReactElement<{ id?: string }> => isValidElement(node) && typeof node.type === 'string' && ['input', 'select', 'textarea'].includes(node.type);
  const control = nodes.find(isControl); const id = control?.props.id ?? generatedId;
  // 标签独立于 select 的 option 文本；复合数量输入使用其自身的逐控件 aria-label。
  return <div className={`field${full ? ' full' : ''}`}>{control ? <label htmlFor={id}>{label}</label> : <div className="field-label">{label}</div>}{nodes.map(node => node === control ? cloneElement(control, { id }) : node)}</div>;
}
