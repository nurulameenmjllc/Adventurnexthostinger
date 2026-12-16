import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './app/App'
import { installErrorReporting } from './app/lib/monitoring'
import { installPreloadErrorReload } from './app/lib/version-check'
import './styles.css'

// Before the first render, so a crash during startup is reported too.
installErrorReporting()
// A chunk a deploy removed must not blank the page: reload once for the new shell.
installPreloadErrorReload()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
