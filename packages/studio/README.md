# @lakeql/studio

The LakeQL Endpoint Builder as a React component — author and validate endpoint definitions in the browser and export them as JSON or as a `defineEndpoint` file. It powers [editor.lakeql.dev](https://editor.lakeql.dev).

## Installation

```bash
pnpm add @lakeql/studio react react-dom better-themes
```

`react`, `react-dom` (19) and `better-themes` are peer dependencies.

## Usage

```tsx
import { EndpointBuilder } from "@lakeql/studio"
import { ThemeProvider } from "better-themes"

import "@lakeql/studio/styles.css"

export function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <EndpointBuilder />
    </ThemeProvider>
  )
}
```

The builder runs only in the browser and needs no backend. It fills the viewport, so render it as the page's root content. Below a width of 768px it shows a "Desktop only" notice; pass `desktopOnly={false}` to render the mobile layout instead.

## Documentation

See the [Endpoint Builder documentation](https://lakeql.dev/docs/lakeql/endpoints/endpoint-builder) for the views, import and export.

## License

[Apache-2.0](../../LICENSE)
