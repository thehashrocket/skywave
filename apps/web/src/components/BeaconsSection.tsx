"use client";

import type { ReactNode } from "react";
import { TabPanel, useTabTail } from "@/components/ListenTabs";
import { ghostNetTail } from "@/lib/ghostnet";
import { useServerTick } from "@/lib/use-server-tick";

const MINUTE = 60_000;

/**
 * Beacons and nets (#236): the IBP beacon strip and the GhostNet strip, things
 * to listen to, in their own tab of the panel under the waterfall (#242). They
 * lived in the receiver drawer until #236 reversed D15. Each strip stays a folded
 * `<details>` inside. While another tab is shown this one's tab carries the
 * GhostNet tail ("next in 1d 3h"), once a minute.
 */
export function BeaconsSection({ children }: { children: ReactNode }) {
  const now = useServerTick(MINUTE);
  useTabTail("beacons", now === null ? null : ghostNetTail(now));
  return (
    <div className="presets">
      <TabPanel id="beacons">
        <div className="beacons-nets-strips">{children}</div>
      </TabPanel>
    </div>
  );
}
