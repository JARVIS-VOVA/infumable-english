import axios, { AxiosError } from 'axios'
import snakecaseKeys from 'snakecase-keys'
import camelcaseKeys from 'camelcase-keys'
import { BACKEND_URL } from 'src/config/env'
import { isOnline } from './connection'
import { sessionRequestAdapter } from './sessionRequests'

const api = axios.create({
  baseURL: BACKEND_URL,
  withCredentials: true,
})
api.defaults.adapter = sessionRequestAdapter(axios.getAdapter(api.defaults.adapter))

api.interceptors.request.use(
  (config) => {
    if (!isOnline() && config.method !== 'get' && config.method !== 'head' && config.method !== 'options') {
      throw new AxiosError('No internet connection', AxiosError.ERR_NETWORK, config)
    }

    const newConfig = { ...config }

    if (newConfig.params) {
      newConfig.params = snakecaseKeys(newConfig.params, { deep: true })
    }

    if (newConfig.data && !(newConfig.data instanceof FormData)) {
      newConfig.data = snakecaseKeys(newConfig.data, { deep: true })
    }

    return newConfig
  },
  (error) => Promise.reject(error)
)

api.interceptors.response.use(
  (response) => {
    if (response.data) {
      response.data = camelcaseKeys(response.data, { deep: true })
    }
    return response
  },
  (error) => {
    return Promise.reject(error)
  }
)

export default api
