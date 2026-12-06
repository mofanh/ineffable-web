// Follow the same composer reference and tab actions that a user can perform.
export async function openVersion(page, workspace, object, version) {
  const composer = page.locator('[data-slot="chat-workbench"] textarea').first()
  const back = page.locator('[data-slot="workbench-resource-header"], [data-slot="app-page-header"]').getByRole("button", { name: /^(Conversations|会话)$/ })
  await composer.or(back).filter({ visible: true }).first().waitFor()
  if (!await composer.isVisible()) await back.click()
  await composer.waitFor()
  const label = "Reference " + version
  await composer.evaluate((node, text) => {
    const data = new DataTransfer()
    data.setData("text/plain", text)
    node.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }))
  }, "[" + label + "](workspace://" + [workspace, object, version].join("/") + ")")
  const tag = page.locator("[data-workspace-file-tags]").getByRole("button", { name: label, exact: true })
  await tag.click()
  const remove = tag.locator("..").getByRole("button").last()
  if (await remove.isVisible()) await remove.click()
}

export async function openSettings(page, account, label = "Settings") {
  await page.getByRole("button", { name: account, exact: true }).click()
  await page.getByRole("menuitem", { name: label, exact: true }).click()
}
