import { cn } from '@/lib/utils';
const field = 'w-full rounded-md border border-input bg-card px-3 text-sm placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-50';
export const Input = ({ className, ...p }: React.ComponentProps<'input'>) => <input className={cn(field, 'h-9', className)} {...p} />;
export const Textarea = ({ className, ...p }: React.ComponentProps<'textarea'>) => <textarea className={cn(field, 'min-h-20 py-2 leading-relaxed', className)} {...p} />;
export const Select = ({ className, ...p }: React.ComponentProps<'select'>) => <select className={cn(field, 'h-9 cursor-pointer', className)} {...p} />;
export function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return <label className={cn('grid content-start gap-1.5', className)}><span className="text-[13px] font-semibold">{label}</span>{children}{hint && <span className="text-xs text-muted-foreground">{hint}</span>}</label>;
}
