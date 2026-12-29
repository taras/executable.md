export const ORG = "https://github.com/orgs/github/projects/4247";
export const USER = "https://github.com/users/octocat/projects/7";
export const ENDPOINT = "https://api.github.com";
export const ISSUE = {
  id: 1,
  content_type: "Issue",
  fields: [{ id: 67890, name: "Status", data_type: "single_select", value: { name: "Ready" } }],
  content: { html_url: "https://github.com/elsewhere/other-repo/issues/9", title: "Ready" },
};
export function attributes(url: string, extra = "") {
  return `url="${url}" as="result" ${extra}`;
}
