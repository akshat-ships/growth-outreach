import { cn } from '@/lib/utils';
export const Table = ({ className, ...p }: React.ComponentProps<'table'>) => <div className="w-full overflow-x-auto"><table className={cn('w-full text-sm', className)} {...p} /></div>;
export const TableHeader = (p: React.ComponentProps<'thead'>) => <thead className="bg-muted/60 [&_tr]:border-b [&_tr]:border-border" {...p} />;
export const TableBody = (p: React.ComponentProps<'tbody'>) => <tbody className="[&_tr:last-child]:border-0" {...p} />;
export const TableRow = ({ className, ...p }: React.ComponentProps<'tr'>) => <tr className={cn('border-b border-border transition-colors hover:bg-muted/40', className)} {...p} />;
export const TableHead = ({ className, ...p }: React.ComponentProps<'th'>) => <th className={cn('h-9 whitespace-nowrap px-3 text-left text-xs font-semibold text-muted-foreground', className)} {...p} />;
export const TableCell = ({ className, ...p }: React.ComponentProps<'td'>) => <td className={cn('px-3 py-2.5 align-top', className)} {...p} />;
