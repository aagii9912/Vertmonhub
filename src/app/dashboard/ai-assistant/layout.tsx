'use client';

export default function AIAssistantLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <div className="-m-6 h-[calc(100dvh-var(--header-h))] xl:-m-8 overflow-hidden">
            {children}
        </div>
    );
}
