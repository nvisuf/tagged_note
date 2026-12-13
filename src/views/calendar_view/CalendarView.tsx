import React from 'react'
import { Calendar } from 'lucide-react'

export const CalendarView: React.FC = () => {
    return (
        <div className="space-y-6 animate-in fade-in duration-150">
            <div className="p-12 text-center border border-dashed border-border rounded-xl space-y-3 bg-muted/10">
                <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mx-auto text-muted-foreground">
                    <Calendar className="w-6 h-6" />
                </div>
            </div>
        </div>
    )
}