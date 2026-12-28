import ChatClient from "./ChatClient";
import NoriMascot from "../components/NoriMascot";

export default function AdvisorPage() {
    return (
        <div className="mx-auto h-full max-w-8xl space-y-6 px-0 sm:px-0 lg:px-0">
            <div className="flex items-center gap-3">
                <NoriMascot size={62} mood="waving" />
                <div>
                    <div className="text-sm font-semibold text-foreground">Nori · AI Financial Buddy</div>
                    <div className="text-xs text-muted-foreground">Ask anything about your money — Nori always checks before making edits</div>
                </div>
            </div>
            <ChatClient />
        </div>
    );
}
