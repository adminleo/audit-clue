import { type PropsWithChildren, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { AdminDashboard } from "./admin/AdminDashboard.tsx";
import { AdminRecords } from "./admin/AdminRecords.tsx";
import { FigureDetail } from "./admin/FigureDetail.tsx";
import { FiguresPage } from "./admin/FiguresPage.tsx";
import { Layout } from "./Layout.tsx";
import { DocumentViewer } from "./pages/DocumentViewer.tsx";
import { Entry } from "./pages/Entry.tsx";
import { ExpenseReviews } from "./pages/ExpenseReviews.tsx";
import { LeadBoard } from "./pages/LeadBoard.tsx";
import { PersonCaseFile } from "./pages/PersonCaseFile.tsx";
import { Planner } from "./pages/Planner.tsx";
import { PreviewProvider } from "./components/PreviewRevision.tsx";
import { GraphExplorer } from "./pages/GraphExplorer.tsx";
import { Landing } from "./pages/Landing.tsx";
import { Legal } from "./pages/Legal.tsx";
import { Login } from "./pages/Login.tsx";
import { Signup } from "./pages/Signup.tsx";
import { Users } from "./pages/Users.tsx";
import { AccusationScreen } from "./wb/AccusationsScreen.tsx";
import { CasesScreen } from "./wb/CasesScreen.tsx";
import { ChatScreen } from "./wb/ChatScreen.tsx";
import { IntakeScreen } from "./wb/IntakeScreen.tsx";
import { ReportScreen } from "./wb/ReportScreen.tsx";
import { RequestsScreen } from "./wb/RequestsScreen.tsx";
import { RulesScreen } from "./wb/RulesScreen.tsx";
import { WorkbenchShell } from "./wb/Shell.tsx";
import { TestsScreen } from "./wb/TestsScreen.tsx";
import "./style.css";

/** Pages from outside the six steps (graph, account) sit in the same column as the step screens. */
const Page = ({ children }: { children: React.ReactNode }) => (
  <div className="workbench mx-auto w-full max-w-6xl px-8 py-8">{children}</div>
);

function AppRoot({ children }: PropsWithChildren) {
  return (
    <StrictMode>
      <PreviewProvider>{children}</PreviewProvider>
    </StrictMode>
  );
}

createRoot(document.getElementById("root")!).render(
  <AppRoot>
    <BrowserRouter>
      <Routes>
        <Route index element={<Landing />} />
        <Route path="login" element={<Login />} />
        <Route path="signup" element={<Signup />} />
        <Route path="legal" element={<Legal />} />
        <Route path="app" element={<WorkbenchShell />}>
          <Route index element={<Navigate to="cases" replace />} />
          <Route path="intake/*" element={<IntakeScreen />} />
          <Route path="rules/*" element={<RulesScreen />} />
          <Route path="tests" element={<TestsScreen />} />
          <Route path="cases/:caseId?" element={<CasesScreen />} />
          <Route
            path="leads"
            element={
              <Page>
                <LeadBoard />
              </Page>
            }
          />
          <Route
            path="person/:personId"
            element={
              <Page>
                <PersonCaseFile />
              </Page>
            }
          />
          <Route
            path="entry/:txId"
            element={
              <Page>
                <Entry />
              </Page>
            }
          />
          <Route
            path="doc/:documentId"
            element={
              <Page>
                <DocumentViewer />
              </Page>
            }
          />
          <Route
            path="reviews/:txId?"
            element={
              <Page>
                <ExpenseReviews />
              </Page>
            }
          />
          <Route
            path="planner"
            element={
              <Page>
                <Planner />
              </Page>
            }
          />
          <Route path="accuse" element={<Navigate to="/app/report" replace />} />
          <Route path="accuse/:draftId" element={<AccusationScreen />} />
          <Route path="chat" element={<ChatScreen />} />
          <Route path="requests" element={<RequestsScreen />} />
          <Route path="requests/sent/:key" element={<RequestsScreen />} />
          <Route path="report" element={<ReportScreen />} />
          <Route path="report/accusations/:draftId" element={<AccusationScreen />} />
          <Route
            path="graph"
            element={
              <Page>
                <GraphExplorer />
              </Page>
            }
          />
          <Route
            path="account"
            element={
              <Page>
                <Users />
              </Page>
            }
          />
          <Route path="users" element={<Navigate to="/app/account" replace />} />
        </Route>
        <Route path="admin" element={<Layout />}>
          <Route index element={<AdminDashboard />} />
          <Route path="figures" element={<FiguresPage />} />
          <Route path="figures/:figureId" element={<FigureDetail />} />
          <Route path="records/:table?" element={<AdminRecords />} />
          <Route path="users" element={<Users />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </AppRoot>,
);
