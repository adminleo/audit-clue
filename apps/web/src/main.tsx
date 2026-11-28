import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { AdminDashboard } from "./admin/AdminDashboard.tsx";
import { AdminRecords } from "./admin/AdminRecords.tsx";
import { FigureDetail } from "./admin/FigureDetail.tsx";
import { FiguresPage } from "./admin/FiguresPage.tsx";
import { Layout } from "./Layout.tsx";
import { Landing } from "./pages/Landing.tsx";
import { Legal } from "./pages/Legal.tsx";
import { Login } from "./pages/Login.tsx";
import { Signup } from "./pages/Signup.tsx";
import { Users } from "./pages/Users.tsx";
import { Accusations } from "./pages/Accusations.tsx";
import { DocumentViewer, ZipViewer } from "./pages/DocumentViewer.tsx";
import { Entry } from "./pages/Entry.tsx";
import { ExpenseReviews } from "./pages/ExpenseReviews.tsx";
import { GraphExplorer } from "./pages/GraphExplorer.tsx";
import { LeadBoard } from "./pages/LeadBoard.tsx";
import { Log } from "./pages/Log.tsx";
import { PersonCaseFile } from "./pages/PersonCaseFile.tsx";
import { Planner } from "./pages/Planner.tsx";
import "./style.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route index element={<Landing />} />
        <Route path="login" element={<Login />} />
        <Route path="signup" element={<Signup />} />
        <Route path="legal" element={<Legal />} />
        <Route path="app" element={<Layout />}>
          <Route index element={<LeadBoard />} />
          <Route path="users" element={<Users />} />
          <Route path="person/:personId" element={<PersonCaseFile />} />
          <Route path="entry/:txId" element={<Entry />} />
          <Route path="reviews/:txId?" element={<ExpenseReviews />} />
          <Route path="doc/:documentId" element={<DocumentViewer />} />
          <Route path="zip/*" element={<ZipViewer />} />
          <Route path="planner" element={<Planner />} />
          <Route path="accuse/:draftId?" element={<Accusations />} />
          <Route path="log" element={<Log />} />
          <Route path="graph" element={<GraphExplorer />} />
        </Route>
        <Route path="admin" element={<Layout />}>
          <Route index element={<AdminDashboard />} />
          <Route path="figures" element={<FiguresPage />} />
          <Route path="figures/:figureId" element={<FigureDetail />} />
          <Route path="records/:table?" element={<AdminRecords />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
