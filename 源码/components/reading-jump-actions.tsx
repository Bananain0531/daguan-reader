import {Check, Undo2} from 'lucide-react';
import './reading-jump-actions.css';

type Props = {
  onReturn: () => void;
  onConfirm: () => void;
};

export function ReadingJumpActions({onReturn, onConfirm}: Props) {
  return <div className="reading-jump-actions" role="group" aria-label="临时回看">
    <button type="button" onClick={onReturn}>
      <Undo2 size={15} aria-hidden="true"/>返回原页
    </button>
    <button type="button" className="reading-jump-confirm" onClick={onConfirm}>
      <Check size={15} aria-hidden="true"/>确认跳转此页
    </button>
  </div>;
}
