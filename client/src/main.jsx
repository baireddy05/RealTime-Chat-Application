import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import './mobile.css'
import './actions.css'
import './desktop.css'
import './options.css'
import './glass.css'
import './location.css'
import './motion.css'
import './lib/notification'
import { initTouchSpringFeedback } from './lib/touchSpring'
import { BrowserRouter } from 'react-router-dom'

initTouchSpringFeedback()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
)
