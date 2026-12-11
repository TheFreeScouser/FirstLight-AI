import { useApp } from "./ui/state";
import { Overview } from "./ui/pages/Overview";
import { Projects } from "./ui/pages/Projects";
import { ProjectDetail } from "./ui/pages/ProjectDetail";
import { Actions } from "./ui/pages/Actions";
import { Reports, ReportView } from "./ui/pages/Reports";
import { Import } from "./ui/pages/Import";
import { Settings } from "./ui/pages/Settings";
import { Findings } from "./ui/pages/Findings";

export function App() {
  const { route, entry } = useApp();
  // Keyed by workspace and record so per-page state never leaks between records or workspaces.
  const key = `${entry.id}:${route.page}:${route.id ?? ""}`;
  switch (route.page) {
    case "overview":
      return <Overview key={key} />;
    case "projects":
      return <Projects key={key} />;
    case "project":
      return <ProjectDetail key={`${key}:${route.tab ?? ""}`} id={route.id!} />;
    case "actions":
      return <Actions key={key} />;
    case "reports":
      return <Reports key={key} />;
    case "report":
      return <ReportView key={key} id={route.id!} />;
    case "import":
      return <Import key={key} />;
    case "settings":
      return <Settings key={key} />;
    case "findings":
      return <Findings key={`${key}:${route.tab ?? ""}`} />;
  }
}
