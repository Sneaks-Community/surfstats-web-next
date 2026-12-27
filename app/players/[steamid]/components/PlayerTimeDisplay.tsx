"use client";

import { useState } from "react";
import { Clock } from "lucide-react";
import StatTile from "@/components/StatTile";
import { formatPlaytime, formatPlaytimeToggle } from "@/lib/utils";

interface PlayerTimeDisplayProps {
  totalSeconds: number;
}

export default function PlayerTimeDisplay({ totalSeconds }: PlayerTimeDisplayProps) {
  const [showDays, setShowDays] = useState(true);

  return (
    <StatTile
      icon={Clock}
      value={showDays ? formatPlaytime(totalSeconds) : formatPlaytimeToggle(totalSeconds)}
      label="Time Played"
      accent="secondary"
      onClick={() => setShowDays(!showDays)}
      ariaLabel={`Time played, showing ${showDays ? 'days' : 'hours'}. Activate to switch.`}
    />
  );
}
