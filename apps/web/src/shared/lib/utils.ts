/** `cn`: joins class names and lets a later Tailwind class override an earlier one (the shadcn helper). */
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
