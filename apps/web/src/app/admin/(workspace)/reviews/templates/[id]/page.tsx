'use client';
import { useParams } from 'next/navigation';
import { TemplateEditor } from '@/features/reviews/template-admin';

export default function ReviewTemplatePage() {
  const { id } = useParams<{ id: string }>();
  return <TemplateEditor id={id} />;
}
