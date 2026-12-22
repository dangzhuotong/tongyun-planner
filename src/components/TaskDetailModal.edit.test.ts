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
};

type Props = Record<string, any>;

function render(task: Task, extra: Props = {}) {
  view.cursor = 0;
  const found: Record<string, Props> = {};
  const text = zhCN.taskCard;
  function visit(node: unknown) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isValidElement<Props>(node)) return;
    const { props } = node;
    if (node.type === "input" && props["aria-label"] === text.editTitle) found.titleInput = props;
    if (node.type === "button" && props.title === text.editTitle) found.titleButton = props;
    if (node.type === "button" && props.children?.[1] === zhCN.listView.deleteTask)
      found.deleteButton = props;
    if (node.type === "button" && props.children === zhCN.common.delete) found.confirmDelete = props;
    if (node.type === "button" && props.children === zhCN.common.cancel) found.cancelDelete = props;
    if (props.children === text.confirmDeleteTask) found.confirmText = props;
    visit(props.children);
  }
  visit(
    TaskDetailModal({
      task,
      onClose: extra.onClose,
      onEditTask: extra.onEditTask,
      onDeleteTask: extra.onDeleteTask,
      onToggleSubtask: vi.fn(),
      onAddSubtask: vi.fn(),
      onSaveNotes: vi.fn(),
      onUpdateTags: vi.fn(),
    }),
  );
  return found;
}

describe("task detail title editing and deletion", () => {
  let actions: Props;
  beforeEach(() => {
    view.values = [];
    actions = { onClose: vi.fn(), onEditTask: vi.fn(), onDeleteTask: vi.fn() };
  });

  const startEditing = () => {
    render(task, actions).titleButton.onClick();
    return render(task, actions).titleInput;
  };
  const key = (k: string) => ({
    key: k,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  });

  it("shows an editable title and saves the trimmed title on Enter", () => {
    expect(render(task, actions).titleButton).toBeDefined();
    const input = startEditing();
    expect(input.value).toBe("Plan");
    input.onChange({ target: { value: "  Plan B  " } });
    const editing = render(task, actions).titleInput;
    const enter = key("Enter");
    editing.onKeyDown(enter);
    expect(enter.preventDefault).toHaveBeenCalled();
    expect(actions.onEditTask).toHaveBeenCalledWith("a", { title: "Plan B" });
    expect(render(task, actions).titleInput).toBeUndefined();
  });

  it("saves on blur", () => {
    startEditing().onChange({ target: { value: "Blurred" } });
    render(task, actions).titleInput.onBlur();
    expect(actions.onEditTask).toHaveBeenCalledWith("a", { title: "Blurred" });
  });

  it("cancels on Escape without saving and without letting the blur save", () => {
    startEditing().onChange({ target: { value: "Changed" } });
    const editing = render(task, actions).titleInput;
    const esc = key("Escape");
    editing.onKeyDown(esc);
    expect(esc.stopPropagation).toHaveBeenCalled();
    const after = render(task, actions);
    expect(after.titleInput).toBeUndefined();
    // Esc 之后输入框卸载可能触发失焦，也不应写回。
    editing.onBlur();
    expect(actions.onEditTask).not.toHaveBeenCalled();
    expect(actions.onClose).not.toHaveBeenCalled();
  });

  it("does not overwrite the title with an empty or unchanged value", () => {
    startEditing().onChange({ target: { value: "   " } });
    render(task, actions).titleInput.onKeyDown(key("Enter"));
    startEditing().onChange({ target: { value: " Plan " } });
    render(task, actions).titleInput.onBlur();
    expect(actions.onEditTask).not.toHaveBeenCalled();
  });

  it("deletes only after inline confirmation and then closes the modal", () => {
    const first = render(task, actions);
    expect(first.confirmDelete).toBeUndefined();
    first.deleteButton.onClick();
    expect(actions.onDeleteTask).not.toHaveBeenCalled();
    const confirming = render(task, actions);
    expect(confirming.confirmText).toBeDefined();
    confirming.cancelDelete.onClick();
    expect(render(task, actions).confirmDelete).toBeUndefined();
    expect(actions.onDeleteTask).not.toHaveBeenCalled();

    render(task, actions).deleteButton.onClick();
    render(task, actions).confirmDelete.onClick();
    expect(actions.onDeleteTask).toHaveBeenCalledWith("a");
    expect(actions.onClose).toHaveBeenCalledTimes(1);
  });

  it("hides the delete entry when no delete handler is given", () => {
    const rest = { onClose: actions.onClose, onEditTask: actions.onEditTask };
    expect(render(task, rest).deleteButton).toBeUndefined();
  });
});
