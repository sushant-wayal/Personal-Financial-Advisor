import React from "react";
import IpoIntelligenceClient from "./IpoIntelligenceClient";

export const metadata = {
  title: "IPO Intelligence | North",
  description: "Institutional Indian IPO recommendation engine with consolidated NSE+BSE subscription demand, anchor signals, and personal capital allocation.",
};

export default function IpoIntelligencePage() {
  return <IpoIntelligenceClient />;
}
