import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement } from "react";
import type { Task } from "../types";
import zhCN from "../i18n/zh-CN";
import { TaskDetailModal } from "./TaskDetailModal";

// Re-render the same modal with new props, keeping the user's draft state across renders.
const view = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  const slot = (initial: unknown) => {
    const i = view.cursor++;
    if (!(i in view.values)) view.values[i] = initial;
    return i;
  };
  return {
    ...react,
    default: { ...react, memo: (fn: unknown) => fn, useMemo: (fn: () => unknown) => fn() },
    useState: (initial: unknown) => {
      const i = slot(initial);
      return [
        view.values[i],
        (value: unknown) => {
          view.values[i] = value;
        },
      ];
    },
    useRef: (current: unknown) => view.values[slot({ current })],
    useEffect: () => {},
    useLayoutEffect: (effect: () => void) => effect(),
  };
});
vi.mock("../i18n/LanguageContext", () => ({ useTranslation: () => ({ t: zhCN }) }));
vi.mock("../utils/storage", () => ({
  getAttachmentPath: () => "file",
  storageManager: {
    isConfigured: () => true,
    getPublicUrl: () => null,
    uploadFile: async () => "file",
  },
}));

const task: Task = {
  id: "a",
  title: "Plan",
  category: "urgent-important",
  project: "old",
  notes: "old",
};
const actions = {
  onEditTask: vi.fn(),
  onSaveNotes: vi.fn(),
  onUpdateTags: vi.fn(),
  onClose: vi.fn(),
  onToggleSubtask: vi.fn(),
  onAddSubtask: vi.fn(),
};

function render(task: Task) {
  view.cursor = 0;
  const fields: Record<string, any> = {};
  function visit(node: unknown) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isValidElement<Record<string, any>>(node)) return;
    const { props } = node;
    if (node.type === "textarea") fields.notes = props;
    if (props.children === zhCN.listView.saveNotes) fields.save = props;
    if (props.list === "planner-project-names") fields.project = props;
    if (props.type === "date" || props.type === "time" || props.type === "file")
      fields[props.type] = props;
    if (props.children === "+") fields.increment = props;
    if (props.placeholder === zhCN.taskCard.tagPlaceholder) fields.tag = props;
    if (node.type === "form" && props.children?.props?.placeholder === zhCN.taskCard.tagPlaceholder)
      fields.tags = props;
    if (props.options && props.dropdownAlign === "top") fields.priority = props;
    visit(props.children);
  }
  visit(TaskDetailModal({ ...actions, task }));
  return fields;
}

beforeEach(() => {
  vi.clearAllMocks();
  view.values = [];
});

describe("task detail updates from the other window", () => {
  it("reads new values and does not write back an untouched note or project", () => {
    render(task);
    const next = render({
      ...task,
      project: "new",
      notes: "new",
      dueDate: "2026-12-17",
      dueTime: "09:00",
      priority: "high",
      estimatedPomodoros: 4,
    });
    expect(next.notes.value).toBe("new");
    expect(next.project.value).toBe("new");
    expect(next.date.value).toBe("2026-12-17");
    expect(next.time.value).toBe("09:00");
    expect(next.priority.value).toBe("high");
    next.project.onBlur({ currentTarget: { value: "old" } });
    next.save.onClick();
    expect(actions.onEditTask).not.toHaveBeenCalled();
    expect(actions.onSaveNotes).not.toHaveBeenCalled();
    next.increment.onClick();
    expect(actions.onEditTask).toHaveBeenCalledWith("a", { estimatedPomodoros: 5 });
  });

  it("keeps a cleared note and local text while using the latest remote tags", () => {
    const first = render(task);
    first.notes.onChange({ target: { value: "" } });
    first.project.onChange({ target: { value: "draft" } });
    first.tag.onChange({ target: { value: "local" } });
    const next = render({ ...task, notes: "new", project: "new", tags: ["remote"] });
    expect(next.notes.value).toBe("");
    expect(next.project.value).toBe("draft");
    next.tags.onSubmit({ preventDefault() {} });
    next.project.onBlur();
    next.save.onClick();
    expect(actions.onSaveNotes).toHaveBeenCalledWith("a", "");
    expect(actions.onEditTask).toHaveBeenCalledWith("a", { project: "draft" });
    expect(actions.onUpdateTags).toHaveBeenCalledWith("a", ["remote", "local"]);
    const later = render({ ...task, notes: "later", project: "later" });
    expect(later.notes.value).toBe("later");
    expect(later.project.value).toBe("later");
  });

  it("appends to the latest attachment list if it changes during upload", async () => {
    const file = {
      name: "local.txt",
      type: "text/plain",
      size: 0,
      arrayBuffer: async () => new ArrayBuffer(0),
    };
    const upload = render(task).file.onChange({ target: { files: [file] } });
    const remote = {
      id: "b",
      name: "remote",
      type: "text/plain",
      size: 1,
      path: "remote",
      createdAt: "today",
    };
    render({ ...task, attachments: [remote] });
    await upload;
    expect(actions.onEditTask).toHaveBeenCalledWith("a", {
      attachments: [remote, expect.objectContaining({ name: "local.txt" })],
    });
  });
});
