import {
  PROJECT_STATUSES,
  TASK_PRIORITIES,
  type ProjectStatus,
  type TaskPriority,
} from "@open-doing/types";

import {
  readSearchParam,
  readSearchParamValues,
  writeSearchParam,
  writeSearchParamValues,
  type SearchParamInput,
} from "./list-view-url";

export const PROJECT_SORTS = [
  "created_asc",
  "created_desc",
  "due_asc",
  "priority_desc",
] as const;

export type ProjectSort = (typeof PROJECT_SORTS)[number];

export interface ProjectListView {
  statuses: ProjectStatus[];
  priorities: TaskPriority[];
  tagIds: string[];
  keyword: string;
  sort: ProjectSort;
  page: number;
}

export const DEFAULT_PROJECT_LIST_VIEW: ProjectListView = {
  statuses: [],
  priorities: [],
  tagIds: [],
  keyword: "",
  sort: "created_asc",
  page: 1,
};

const projectStatuses = new Set<string>(PROJECT_STATUSES);
const taskPriorities = new Set<string>(TASK_PRIORITIES);
const projectSorts = new Set<string>(PROJECT_SORTS);

function uniqueValid<T extends string>(
  values: string[],
  valid: Set<string>,
): T[] {
  return values.filter((value): value is T => valid.has(value));
}

export function parseProjectListView(
  input: SearchParamInput,
  validTagIds?: ReadonlySet<string>,
): ProjectListView {
  const page = Number.parseInt(readSearchParam(input, "page") ?? "1", 10);
  const sort = readSearchParam(input, "sort");
  return {
    statuses: uniqueValid<ProjectStatus>(
      readSearchParamValues(input, "status"),
      projectStatuses,
    ),
    priorities: uniqueValid<TaskPriority>(
      readSearchParamValues(input, "priority"),
      taskPriorities,
    ),
    tagIds: readSearchParamValues(input, "tag").filter(
      (id) => validTagIds === undefined || validTagIds.has(id),
    ),
    keyword: (readSearchParam(input, "q") ?? "").slice(0, 100),
    sort: sort && projectSorts.has(sort) ? (sort as ProjectSort) : "created_asc",
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

/** Write project view state while preserving unrelated query parameters. */
export function projectListViewToParams(
  view: ProjectListView,
  current: URLSearchParams = new URLSearchParams(),
): URLSearchParams {
  const params = new URLSearchParams(current);
  writeSearchParamValues(params, "status", view.statuses);
  writeSearchParamValues(params, "priority", view.priorities);
  writeSearchParamValues(params, "tag", view.tagIds);
  writeSearchParam(params, "q", view.keyword.trim());
  writeSearchParam(
    params,
    "sort",
    view.sort === DEFAULT_PROJECT_LIST_VIEW.sort ? null : view.sort,
  );
  writeSearchParam(params, "page", view.page > 1 ? view.page : null);
  return params;
}
