import { field } from "../shared/fieldPath.js";

export function executeSort(config, input) {
  const fields = config.fields?.length
    ? config.fields
    : [
        {
          field: config.field || "value",
          direction: config.direction || "asc",
        },
      ];
  return {
    main: [...input].sort((a, b) => {
      for (const f of fields) {
        const x = field(a.json, f.field),
          y = field(b.json, f.field);
        const cmp =
          x == null
            ? y == null
              ? 0
              : 1
            : y == null
              ? -1
              : typeof x === "number" && typeof y === "number"
                ? x - y
                : String(x).localeCompare(String(y), "zh-Hant", {
                    numeric: true,
                  });
        if (cmp) return f.direction === "desc" ? -cmp : cmp;
      }
      return 0;
    }),
  };
}
