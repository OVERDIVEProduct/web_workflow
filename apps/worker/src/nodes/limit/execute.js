export function executeLimit(config, input) {
  const count = Number(config.count ?? 10);
  if (!Number.isInteger(count) || count < 0)
    throw Error("Limit count must be a nonnegative integer");
  return {
    main:
      config.position === "last"
        ? input.slice(Math.max(0, input.length - count))
        : input.slice(0, count),
  };
}
