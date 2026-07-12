import { createApp, ref, onMounted } from 'vue'
import axios from 'axios'
import './style.css'

const App = {
  setup() {
    const message = ref('正在检查后端服务...')

    onMounted(async () => {
      try {
        await axios.get('/api/healthz')
        message.value = 'Vue 3 前端和 Python 后端已就绪'
      } catch (error) {
        message.value = '请先在 8002 端口启动 Python 后端服务，然后刷新页面'
      }
    })

    return { message }
  },
  template: `
    <main>
      <h1>Antcode Vue 3 + Python 模板</h1>
      <p>{{ message }}</p>
    </main>
  `,
}

createApp(App).mount('#app')
