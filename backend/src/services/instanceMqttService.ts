import { MqttService } from './mqttService.js'
import { SpotInstanceService } from './spotInstanceService.js'
import logger from '../utils/logger.js'

interface InstanceEvent {
  event_type: string
  instance_id: string
  timestamp: number
  data: any
}

interface InstanceHeartbeat {
  instance_id: string
  timestamp: number
  service_status: string
}

interface SpotInterruptionData {
  instance_id: string
  action: string
  notice_time: number
}

export class InstanceMqttService {
  private static instance: InstanceMqttService
  private mqttService: MqttService
  private spotInstanceService: SpotInstanceService
  private subscribedTopics = new Set<string>()

  constructor() {
    this.mqttService = MqttService.getInstance()
    this.spotInstanceService = SpotInstanceService.getInstance()
  }

  static getInstance(): InstanceMqttService {
    if (!InstanceMqttService.instance) {
      InstanceMqttService.instance = new InstanceMqttService()
    }
    return InstanceMqttService.instance
  }

  /**
   * Start listening for instance events via MQTT
   */
  async startListening(): Promise<void> {
    try {
      if (!this.mqttService.isClientConnected()) {
        logger.warn('MQTT service not connected, instance monitoring disabled')
        return
      }

      // Subscribe to all instance events
      await this.subscribeToInstanceEvents()
      
      logger.info('Instance MQTT monitoring started')
    } catch (error) {
      logger.error('Failed to start instance MQTT monitoring', error)
    }
  }

  /**
   * Subscribe to instance event topics
   */
  private async subscribeToInstanceEvents(): Promise<void> {
    const topics = [
      'fluxer/instances/+/started',
      'fluxer/instances/+/state_change', 
      'fluxer/instances/+/heartbeat',
      'fluxer/instances/+/service_ready',
      'fluxer/instances/+/service_stopping',
      'fluxer/instances/+/spot_interruption'
    ]

    for (const topic of topics) {
      if (!this.subscribedTopics.has(topic)) {
        await this.mqttService.subscribeToTopic(topic, (message) => {
          this.handleInstanceMessage(topic, message)
        })
        this.subscribedTopics.add(topic)
        logger.debug(`Subscribed to instance topic: ${topic}`)
      }
    }
  }

  /**
   * Handle incoming instance messages
   */
  private async handleInstanceMessage(topic: string, message: any): Promise<void> {
    try {
      const event = message as InstanceEvent
      const instanceId = event.instance_id
      const eventType = event.event_type

      logger.debug('Received instance event', { 
        instanceId, 
        eventType, 
        topic,
        timestamp: event.timestamp 
      })

      switch (eventType) {
        case 'started':
          await this.handleInstanceStarted(event)
          break
        
        case 'state_change':
          await this.handleStateChange(event)
          break
        
        case 'heartbeat':
          await this.handleHeartbeat(event)
          break
        
        case 'service_ready':
          await this.handleServiceReady(event)
          break
        
        case 'service_stopping':
          await this.handleServiceStopping(event)
          break
        
        case 'spot_interruption':
          await this.handleSpotInterruption(event)
          break
        
        default:
          logger.debug('Unknown instance event type', { eventType, instanceId })
      }

    } catch (error) {
      logger.error('Error handling instance message', { topic, error })
    }
  }

  /**
   * Handle instance started event
   */
  private async handleInstanceStarted(event: InstanceEvent): Promise<void> {
    const { instance_id } = event.data
    
    logger.info('Instance started', { 
      instanceId: instance_id,
      instanceType: event.data.instance_type 
    })

    // Trigger discovery of new instance - make this method public or find alternative
    // await this.spotInstanceService.loadExistingInstances()
    logger.info('New instance detected, manual refresh needed', { instance_id })
  }

  /**
   * Handle instance state change
   */
  private async handleStateChange(event: InstanceEvent): Promise<void> {
    const instanceId = event.instance_id
    const data = event.data

    logger.info('Instance state changed via MQTT', {
      instanceId,
      serviceStatus: data.service_status,
      publicIp: data.public_ip
    })

    // Update instance information in our cache
    await this.spotInstanceService.handleInstanceStateChange(instanceId, 'running')
  }

  /**
   * Handle instance heartbeat
   */
  private async handleHeartbeat(event: InstanceEvent): Promise<void> {
    const heartbeat = event.data as InstanceHeartbeat
    const instanceId = heartbeat.instance_id

    // Update last seen timestamp and health status
    await this.updateInstanceHealth(instanceId, heartbeat.service_status)
  }

  /**
   * Handle service ready notification
   */
  private async handleServiceReady(event: InstanceEvent): Promise<void> {
    const instanceId = event.instance_id
    const data = event.data

    logger.info('AI service ready on instance', {
      instanceId,
      instanceType: data.instance_type,
      publicIp: data.public_ip
    })

    // Update instance as healthy and running
    await this.updateInstanceHealth(instanceId, 'ready')
    
    // Update public IP if available
    if (data.public_ip) {
      await this.updateInstanceIp(instanceId, data.public_ip)
    }
  }

  /**
   * Handle service stopping notification
   */
  private async handleServiceStopping(event: InstanceEvent): Promise<void> {
    const instanceId = event.instance_id

    logger.info('AI service stopping on instance', { instanceId })

    // Mark instance as stopping
    await this.updateInstanceHealth(instanceId, 'stopping')
  }

  /**
   * Handle spot interruption warning
   */
  private async handleSpotInterruption(event: InstanceEvent): Promise<void> {
    const data = event.data as SpotInterruptionData
    const instanceId = data.instance_id

    logger.warn('Spot interruption detected via MQTT', {
      instanceId,
      action: data.action,
      noticeTime: new Date(data.notice_time * 1000)
    })

    // Could trigger automatic replacement here
    // For now, just log the warning
  }

  /**
   * Update instance health status
   */
  private async updateInstanceHealth(instanceId: string, status: string): Promise<void> {
    try {
      // Update health status in spot instance service
      // This would need to be implemented in SpotInstanceService
      logger.debug('Updating instance health', { instanceId, status })
    } catch (error) {
      logger.error('Failed to update instance health', { instanceId, status, error })
    }
  }

  /**
   * Update instance IP address
   */
  private async updateInstanceIp(instanceId: string, publicIp: string): Promise<void> {
    try {
      // Update IP in spot instance cache
      logger.debug('Updating instance IP', { instanceId, publicIp })
    } catch (error) {
      logger.error('Failed to update instance IP', { instanceId, publicIp, error })
    }
  }

  /**
   * Get active instances with health information
   */
  async getInstancesWithHealth(): Promise<any[]> {
    try {
      const instances = await this.spotInstanceService.getAllActiveInstances()
      
      // Add health information from MQTT heartbeats
      // This could be enhanced to track last heartbeat times
      
      return instances
    } catch (error) {
      logger.error('Failed to get instances with health', error)
      return []
    }
  }

  /**
   * Stop instance monitoring
   */
  async stopListening(): Promise<void> {
    try {
      // Unsubscribe from all topics
      for (const topic of this.subscribedTopics) {
        await this.mqttService.unsubscribeFromTopic(topic)
      }
      this.subscribedTopics.clear()
      
      logger.info('Instance MQTT monitoring stopped')
    } catch (error) {
      logger.error('Error stopping instance MQTT monitoring', error)
    }
  }
}