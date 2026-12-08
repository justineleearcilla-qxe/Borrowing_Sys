import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
// Load dark-theme overrides after the shared component styles.
import './theme.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
