import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { Layout } from "./Layout.tsx";
import { Accusations } from "./pages/Accusations.tsx";
import { DocumentViewer, ZipViewer } from "./pages/DocumentViewer.tsx";
import { Entry } from "./pages/Entry.tsx";
import { LeadBoard } from "./pages/LeadBoard.tsx";
import { Log } from "./pages/Log.tsx";
import { PersonCaseFile } from "./pages/PersonCaseFile.tsx";
import { Planner } from "./pages/Planner.tsx";
import "./style.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<LeadBoard />} />
          <Route path="person/:personId" element={<PersonCaseFile />} />
          <Route path="entry/:txId" element={<Entry />} />
          <Route path="doc/:documentId" element={<DocumentViewer />} />
          <Route path="zip/*" element={<ZipViewer />} />
          <Route path="planner" element={<Planner />} />
          <Route path="accuse/:draftId?" element={<Accusations />} />
          <Route path="log" element={<Log />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
