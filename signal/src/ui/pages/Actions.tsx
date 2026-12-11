import { PageHeader } from "../Shell";
import { useEditor } from "../components/editors";
import { ActionsList } from "./ProjectDetail";

export function Actions() {
  const editor = useEditor();
  return (
    <div className="pb-10">
      <PageHeader title="Actions" subtitle="Open actions across all active projects. Change a status here and the overview updates immediately. Add new actions from a project." />
      <div className="px-8">
        <ActionsList editor={editor} showProject />
      </div>
      {editor.element}
    </div>
  );
}
