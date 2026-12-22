import { type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Inbox } from 'lucide-react';

interface EmptyStateProps {
    icon?: ReactNode;
    title: string;
    description?: string;
    action?: ReactNode;
    className?: string;
}

/** Хоосон төлөв: дүрс, юу болсныг хэлэх гарчиг, дараа нь юу хийх товч. */
function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
    return (
        <div className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
            <div className="mb-4 flex size-14 items-center justify-center rounded-full bg-surface-2 text-muted-foreground [&>svg]:size-6">
                {icon || <Inbox />}
            </div>
            <h3 className="text-base font-semibold text-foreground">{title}</h3>
            {description && <p className="mt-1 max-w-md text-sm text-muted-foreground">{description}</p>}
            {action && <div className="mt-5">{action}</div>}
        </div>
    );
}

export { EmptyState };
