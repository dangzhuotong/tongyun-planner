import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement } from "react";
import type { Task } from "../types";
import zhCN from "../i18n/zh-CN";
import { MatrixView } from "./MatrixView";

// Re-render the matrix keeping hook state across renders.
const view = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  const slot = (initial: unknown) => {
    const i = view.cursor++;
    if (!(i in view.values))
      view.values[i] = typeof initial === "function" ? (initial as () => unknown)() : initial;
    return i;
  };
  return {
    ...react,
    default: { ...react, memo: (fn: unknown) => fn, useMemo: (fn: () => unknown) => fn() },
    useMemo: (fn: () => unknown) => fn(),
    useState: (initial: unknown) => {
      const i = slot(initial);
      return [
        view.values[i],
        (value: unknown) => {
          view.values[i] =
            typeof value === "function" ? (value as (prev: unknown) => unknown)(view.values[i]) : value;
        },
      ];
    },
    useRef: (current: unknown) => view.values[slot({ current })],
    useEffect: () => {},
    useLayoutEffect: () => {},
  };
});
vi.mock("../i18n/LanguageContext", () => ({
  useTranslation: () => ({ t: zhCN, locale: "zh-CN" }),
}));
vi.mock("../utils/audioEngine", () => ({
  audioEngine: {
    playPencilScratchSound: vi.fn(),
    playPaperSwipeSound: vi.fn(),
    playPopSound: vi.fn(),
  },
}));

const task: Task = {
  id: "m1",
  title: "Matrix task",
  category: "urgent-important",
};

type Props = Record<string, any>;

function render(extra: Props = {}) {
  view.cursor = 0;
  const found: Record<string, Props> = {};
  function visit(node: unknown) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isValidElement<Props>(node)) return;
    const { props } = node;
    if (node.type === "button" && props["aria-label"] === zhCN.matrix.editTask) found.edit = props;
    if (node.type === "button" && props["aria-label"] === zhCN.listView.deleteTask) {
      if (props.children?.props?.className === "w-3.5 h-3.5" && found.confirming)
        found.confirm = props;
      else if (found.deleteRequested) found.confirm = props;
      else found.delete = props;
    }
    if (node.type === "button" && props["aria-label"] === zhCN.common.cancel) found.cancel = props;
    if (props.children === zhCN.matrix.confirmDelete) found.confirming = props;
    if (node.type === "h4" && props.children === task.title) found.title = props;
    visit(props.children);
  }
  visit(
    MatrixView({
      tasks: [task],
      handleComplete: vi.fn(),
      handleStartFocus: vi.fn(),
      handleAddTask: vi.fn(),
      handleToggleFavorite: vi.fn(),
      handleTogglePin: vi.fn(),
      onTaskClick: extra.onTaskClick,
      onEditTask: vi.fn(),
      handleDeleteTask: extra.handleDeleteTask,
    } as any),
  );
  return found;
}

describe("matrix card edit and delete entries", () => {
  beforeEach(() => {
    view.values = [];
  });

  it("opens the task detail from the card edit button", () => {
    const onTaskClick = vi.fn();
    const edit = render({ onTaskClick, handleDeleteTask: vi.fn() }).edit;
    expect(edit).toBeDefined();
    const stopPropagation = vi.fn();
    edit.onClick({ stopPropagation });
    expect(stopPropagation).toHaveBeenCalled();
    expect(onTaskClick).toHaveBeenCalledWith(task);
  });

  it("asks for confirmation before deleting and deletes only after confirming", () => {
    const handleDeleteTask = vi.fn();
    const props = { onTaskClick: vi.fn(), handleDeleteTask };
    const first = render(props);
    expect(first.delete).toBeDefined();
    expect(first.confirming).toBeUndefined();
    first.delete.onClick({ stopPropagation: vi.fn() });
    expect(handleDeleteTask).not.toHaveBeenCalled();

    const confirming = render(props);
    expect(confirming.confirming).toBeDefined();
    confirming.cancel.onClick();
    const cancelled = render(props);
    expect(cancelled.confirming).toBeUndefined();
    expect(handleDeleteTask).not.toHaveBeenCalled();

    cancelled.delete.onClick({ stopPropagation: vi.fn() });
    const again = render(props);
    again.confirm.onClick();
    expect(handleDeleteTask).toHaveBeenCalledWith("m1");
    expect(render(props).confirming).toBeUndefined();
  });

  it("hides the delete entry when no delete handler is given", () => {
    const only = render({ onTaskClick: vi.fn() });
    expect(only.delete).toBeUndefined();
    expect(only.edit).toBeDefined();
  });
});
