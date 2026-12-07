import MathRenderer from './MathRenderer';
import { useTypewriter } from '@/hooks/useTypewriter';

interface TypewriterContentProps {
  content: string;
  /** True only for the assistant bubble currently receiving streamed text. */
  animate: boolean;
  className?: string;
}

/**
 * Assistant message renderer with a JUPEB-style typing reveal, shared by every
 * JAMB chat surface (full-page tutor, floating tutor, lesson tutor).
 */
export function TypewriterContent({ content, animate, className }: TypewriterContentProps) {
  const { text, isTyping } = useTypewriter(content, animate);
  return <MathRenderer content={isTyping ? `${text}▍` : text} className={className} />;
}

export default TypewriterContent;
