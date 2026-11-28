import "../landing/landing.css";
import { CaseFile } from "../landing/CaseFile.tsx";
import { Closing } from "../landing/Closing.tsx";
import { FlagWaffle } from "../landing/FlagWaffle.tsx";
import { BuiltOn, Hero, Nav } from "../landing/Hero.tsx";
import { LedgerYear } from "../landing/LedgerYear.tsx";
import { RecordOrbit } from "../landing/RecordOrbit.tsx";
import { Rules, Steps } from "../landing/Steps.tsx";
import { UnitCalculator } from "../landing/UnitCalculator.tsx";

export function Landing() {
  return (
    <div className="landing min-h-full">
      <Nav />
      <main>
        <Hero />
        <BuiltOn />
        <CaseFile />
        <RecordOrbit />
        <FlagWaffle />
        <UnitCalculator />
        <LedgerYear />
        <Steps />
        <Rules />
      </main>
      <Closing />
    </div>
  );
}
