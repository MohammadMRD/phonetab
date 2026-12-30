import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { settings } from './lib/settings.ts'

// On a narrow screen a panel is a sheet over the device, so none is open at the start.
if (!matchMedia('(min-width: 768px)').matches) settings.patch({ panel: null })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
