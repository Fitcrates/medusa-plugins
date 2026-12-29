import SesNewsletterModule from ".."

// `query.graph` finds the method of a table by its name, and fails only when somebody asks.
it("lets query.graph read every table", () => {
  const { alias = [] } = (SesNewsletterModule.service.prototype as any).__joinerConfig()
  expect(alias.length).toBeGreaterThan(0)
  for (const { args } of alias) {
    expect(typeof (SesNewsletterModule.service.prototype as any)[`list${args.methodSuffix}`]).toBe("function")
  }
})
