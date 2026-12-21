'use client';
import * as S from '@radix-ui/react-switch';
import { cn } from '@/lib/utils';
export const Switch = ({ className, ...p }: React.ComponentProps<typeof S.Root>) => (
  <S.Root className={cn('peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent bg-input transition-colors data-[state=checked]:bg-success', className)} {...p}>
    <S.Thumb className="block size-4 rounded-full bg-white transition-transform data-[state=checked]:translate-x-4" />
  </S.Root>
);
