import { 
  EventBridgeClient,
  PutRuleCommand,
  PutTargetsCommand,
  DescribeRuleCommand
} from '@aws-sdk/client-eventbridge'
import logger from '../utils/logger.js'
import { SpotInstanceService } from './spotInstanceService.js'

interface EC2StateChangeEvent {
  version: string
  id: string
  'detail-type': 'EC2 Instance State-change Notification'
  source: 'aws.ec2'
  account: string
  time: string
  region: string
  detail: {
    'instance-id': string
    state: string
    'previous-state'?: string
  }
}

interface SpotInterruptionEvent {
  version: string
  id: string
  'detail-type': 'EC2 Spot Instance Interruption Warning'
  source: 'aws.ec2'
  account: string
  time: string
  region: string
  detail: {
    'instance-id': string
    'instance-action': 'hibernate' | 'stop' | 'terminate'
  }
}

export class EC2EventsService {
  private static instance: EC2EventsService
  private eventBridge: EventBridgeClient
  private spotInstanceService: SpotInstanceService

  constructor() {
    this.eventBridge = new EventBridgeClient({
      region: process.env.AWS_REGION || 'eu-west-1',
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID as string,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY as string,
      },
    })

    this.spotInstanceService = SpotInstanceService.getInstance()
    
    logger.info('EC2EventsService initialized')
  }

  static getInstance(): EC2EventsService {
    if (!EC2EventsService.instance) {
      EC2EventsService.instance = new EC2EventsService()
    }
    return EC2EventsService.instance
  }

  /**
   * Set up EventBridge rules to monitor EC2 state changes
   */
  async setupEventBridgeRules(): Promise<void> {
    try {
      await this.setupInstanceStateChangeRule()
      await this.setupSpotInterruptionRule()
      logger.info('EventBridge rules for EC2 monitoring set up successfully')
    } catch (error) {
      logger.error('Failed to setup EventBridge rules', error)
      throw error
    }
  }

  /**
   * Create rule for EC2 instance state changes
   */
  private async setupInstanceStateChangeRule(): Promise<void> {
    const ruleName = 'fluxer-ec2-state-changes'
    
    try {
      // Check if rule already exists
      await this.eventBridge.send(new DescribeRuleCommand({ Name: ruleName }))
      logger.info('EC2 state change rule already exists')
      return
    } catch (error) {
      // Rule doesn't exist, create it
      logger.info('Creating EC2 state change rule')
    }

    // Create the rule
    const ruleCommand = new PutRuleCommand({
      Name: ruleName,
      Description: 'Monitor EC2 instance state changes for Fluxer AI instances',
      EventPattern: JSON.stringify({
        source: ['aws.ec2'],
        'detail-type': ['EC2 Instance State-change Notification'],
        detail: {
          state: ['pending', 'running', 'stopping', 'stopped', 'terminated']
        }
      }),
      State: 'ENABLED'
    })

    await this.eventBridge.send(ruleCommand)

    // Add target (our webhook endpoint)
    const targetCommand = new PutTargetsCommand({
      Rule: ruleName,
      Targets: [
        {
          Id: '1',
          Arn: `arn:aws:events:${process.env.AWS_REGION}:${process.env.AWS_ACCOUNT_ID}:destination/webhook`,
          HttpParameters: {
            HeaderParameters: {
              'Content-Type': 'application/json',
              'X-Event-Type': 'ec2-state-change'
            }
          }
        }
      ]
    })

    await this.eventBridge.send(targetCommand)
    logger.info('EC2 state change rule created successfully')
  }

  /**
   * Create rule for Spot instance interruption warnings
   */
  private async setupSpotInterruptionRule(): Promise<void> {
    const ruleName = 'fluxer-spot-interruption'
    
    try {
      await this.eventBridge.send(new DescribeRuleCommand({ Name: ruleName }))
      logger.info('Spot interruption rule already exists')
      return
    } catch (error) {
      logger.info('Creating Spot interruption rule')
    }

    const ruleCommand = new PutRuleCommand({
      Name: ruleName,
      Description: 'Monitor Spot instance interruption warnings for Fluxer AI',
      EventPattern: JSON.stringify({
        source: ['aws.ec2'],
        'detail-type': ['EC2 Spot Instance Interruption Warning']
      }),
      State: 'ENABLED'
    })

    await this.eventBridge.send(ruleCommand)

    const targetCommand = new PutTargetsCommand({
      Rule: ruleName,
      Targets: [
        {
          Id: '1',
          Arn: `arn:aws:events:${process.env.AWS_REGION}:${process.env.AWS_ACCOUNT_ID}:destination/webhook`,
          HttpParameters: {
            HeaderParameters: {
              'Content-Type': 'application/json',
              'X-Event-Type': 'spot-interruption'
            }
          }
        }
      ]
    })

    await this.eventBridge.send(targetCommand)
    logger.info('Spot interruption rule created successfully')
  }

  /**
   * Handle incoming EC2 state change events
   */
  async handleStateChangeEvent(event: EC2StateChangeEvent): Promise<void> {
    try {
      const instanceId = event.detail['instance-id']
      const newState = event.detail.state
      const previousState = event.detail['previous-state']

      logger.info('Received EC2 state change event', {
        instanceId,
        newState,
        previousState,
        timestamp: event.time
      })

      // Update our local instance tracking
      await this.spotInstanceService.handleInstanceStateChange(instanceId, newState)

      // If instance is terminated, clean up our records
      if (newState === 'terminated') {
        await this.handleInstanceTermination(instanceId)
      }

    } catch (error) {
      logger.error('Error handling EC2 state change event', error)
    }
  }

  /**
   * Handle Spot instance interruption warnings
   */
  async handleSpotInterruptionEvent(event: SpotInterruptionEvent): Promise<void> {
    try {
      const instanceId = event.detail['instance-id']
      const action = event.detail['instance-action']

      logger.warn('Received Spot interruption warning', {
        instanceId,
        action,
        timestamp: event.time
      })

      // Notify about upcoming interruption
      await this.handleSpotInterruption(instanceId, action)

    } catch (error) {
      logger.error('Error handling Spot interruption event', error)
    }
  }

  /**
   * Handle instance termination cleanup
   */
  private async handleInstanceTermination(instanceId: string): Promise<void> {
    try {
      logger.info('Cleaning up terminated instance', { instanceId })
      
      // Remove from active instances tracking
      // This will be handled by SpotInstanceService.handleInstanceStateChange()
      
    } catch (error) {
      logger.error('Error during instance termination cleanup', error)
    }
  }

  /**
   * Handle Spot instance interruption
   */
  private async handleSpotInterruption(instanceId: string, action: string): Promise<void> {
    try {
      logger.warn('Spot instance interruption detected', { instanceId, action })
      
      // Could trigger automatic replacement instance launch here
      // For now, just log the event
      
    } catch (error) {
      logger.error('Error handling Spot interruption', error)
    }
  }
}