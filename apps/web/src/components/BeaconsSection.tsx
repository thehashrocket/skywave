"use client";

import type { ReactNode } from "react";
import { SectionBody, SectionHeading } from "@/components/SectionHeading";
import { ghostNetTail } from "@/lib/ghostnet";
import type { Fold } from "@/lib/section-folds";
import { useServerTick } from "@/lib/use-server-tick";

const MINUTE = 60_000;

/**
 * Beacons and nets (#236): the IBP beacon strip and the GhostNet strip, things
 * to listen to, in their own foldable section below the World map. They lived
 * in the receiver drawer until #236 reversed D15. Each strip stays a folded
 * `<details>` inside. While the section is folded its heading shows the GhostNet
 * tail ("next in 1d 3h"), once a minute.
 */
export function BeaconsSection({ fold, children }: { fold: Fold; children: ReactNode }) {
  const now = useServerTick(MINUTE);
  return (
    <section className="presets" aria-labelledby="beacons-heading">
      <SectionHeading section="beacons" fold={fold} tail={now === null ? null : ghostNetTail(now)}>
        Beacons and nets
      </SectionHeading>
      <SectionBody section="beacons" fold={fold}>
        <div className="beacons-nets-strips">{children}</div>
      </SectionBody>
    </section>
  );
}
