import { cn } from '@/lib/utils';
export const Card = ({ className, ...p }: React.ComponentProps<'section'>) => <section className={cn('min-w-0 rounded-lg border border-border bg-card', className)} {...p} />;
export const CardHeader = ({ className, ...p }: React.ComponentProps<'div'>) => <div className={cn('flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3', className)} {...p} />;
export const CardTitle = ({ className, ...p }: React.ComponentProps<'h2'>) => <h2 className={cn('text-sm font-semibold', className)} {...p} />;
export const CardDescription = ({ className, ...p }: React.ComponentProps<'p'>) => <p className={cn('mt-0.5 text-[13px] text-muted-foreground', className)} {...p} />;
export const CardContent = ({ className, ...p }: React.ComponentProps<'div'>) => <div className={cn('px-4 py-3', className)} {...p} />;
